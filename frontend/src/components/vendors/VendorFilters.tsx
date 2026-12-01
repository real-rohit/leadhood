'use client';

import { useMemo } from 'react';
import { Badge, Button, Chip, Collapse, Group, ScrollArea, Select, Stack, Switch, TextInput } from '@mantine/core';
import { useLocalStorage } from '@mantine/hooks';
import { IconChevronDown, IconChevronUp, IconSearch, IconX } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { VendorsService, type VendorListSort } from '@/services/vendors.service';
import { useT } from '@/i18n/app';
import { kindOptions, sourceOptions, verdictOptions } from './vendor-format';
import { activeFilterCount, EMPTY_VENDOR_STATE, type VendorPageState } from './vendor-url';

interface Props {
  state: VendorPageState;
  onChange: (patch: Partial<VendorPageState>) => void;
}

/** Category chips with vendor counts (from the vendors' offerings and AI categories). */
export function VendorCategoryChips({ value, onChange }: { value: string | null; onChange: (v: string | null) => void }) {
  const { t } = useT();
  const { data } = useQuery({
    queryKey: ['vendors', 'categories'],
    queryFn: () => VendorsService.categories(),
    staleTime: 5 * 60_000,
  });
  const items = data?.items ?? [];
  if (!items.length) return null;
  return (
    <ScrollArea type="never" offsetScrollbars={false}>
      <Chip.Group multiple={false} value={value ?? '__all__'} onChange={(v) => onChange(v === '__all__' ? null : (v as string))}>
        <Group gap={6} wrap="nowrap" pb={2}>
          <Chip value="__all__" size="xs" radius="sm">
            {t('webMore.vendors.allCategories')}
          </Chip>
          {items.map((c) => (
            <Chip key={c.key} value={c.key} size="xs" radius="sm">
              {c.label} ({c.count})
            </Chip>
          ))}
        </Group>
      </Chip.Group>
    </ScrollArea>
  );
}

export function VendorFilters({ state, onChange }: Props) {
  const { t } = useT();
  const { data: filterOptions } = useQuery({
    queryKey: ['vendors', 'filters'],
    queryFn: () => VendorsService.filters(),
    staleTime: 5 * 60_000,
  });
  // Keep a value that is not in the list (e.g. ?product= from the Enquiries board) selectable.
  const toOptions = (opts: { value: string; count: number }[] | undefined, selected: string | null) => {
    const list = (opts ?? []).map((o) => ({ value: o.value, label: `${o.value} (${o.count})` }));
    if (selected && !list.some((o) => o.value === selected)) list.unshift({ value: selected, label: selected });
    return list;
  };
  const productOptions = useMemo(() => toOptions(filterOptions?.products, state.product), [filterOptions, state.product]);
  const cityOptions = useMemo(() => toOptions(filterOptions?.cities, state.city), [filterOptions, state.city]);
  const sortOptions: Array<{ value: VendorListSort; label: string }> = [
    { value: 'last_contact', label: t('webMore.vendors.sortLastContact') },
    { value: 'products', label: t('webMore.vendors.sortProducts') },
    { value: 'rate_date', label: t('webMore.vendors.sortRateDate') },
    { value: 'name', label: t('webMore.vendors.sortName') },
    ...(state.product ? [{ value: 'best_match' as const, label: t('webMore.vendors.sortBestMatch') }] : []),
  ];
  const count = activeFilterCount(state);
  // The second row (AI check, source, catalogue, sort, photos, no chat) folds so vendors show on the first screen.
  const [moreOpen, setMoreOpen] = useLocalStorage<boolean>({
    key: 'vq-vendors-more-filters',
    defaultValue: false,
    getInitialValueInEffect: true,
  });
  const moreActive = [
    state.verdict,
    state.source,
    state.hasCatalogue !== null ? 1 : null,
    state.hasPhotos !== null ? 1 : null,
    state.noChat ? 1 : null,
    state.sort !== 'last_contact' && state.sort !== 'best_match' ? 1 : null,
  ].filter(Boolean).length;

  const clearBtn = (
        <Button
          variant="subtle"
          color="neutral"
          size="xs"
          mb={4}
          leftSection={<IconX size={12} />}
          rightSection={<Badge size="xs" variant="light">{count}</Badge>}
          onClick={() =>
            onChange({
              product: EMPTY_VENDOR_STATE.product,
              category: null,
              city: null,
              kind: null,
              offeringStatus: null,
              verdict: null,
              source: null,
              hasPhotos: null,
              hasCatalogue: null,
              noChat: false,
              sort: state.sort === 'best_match' ? 'last_contact' : state.sort,
            })
          }
        >
          {t('webMore.vendors.clearFilters')}
        </Button>
  );

  return (
    <Stack gap="sm">
    <Group align="flex-end" wrap="wrap" gap="sm">
      <TextInput
        label={t('app.search')}
        placeholder={t('webMore.vendors.searchPh')}
        leftSection={<IconSearch size={14} />}
        value={state.search}
        onChange={(e) => onChange({ search: e.currentTarget.value })}
        w={{ base: '100%', sm: 260 }}
      />
      <Select
        label={t('webMore.products.product')}
        placeholder={t('webMore.vendors.allProducts')}
        searchable
        clearable
        nothingFoundMessage={t('webMore.vendors.noVendorOffers')}
        data={productOptions}
        value={state.product}
        onChange={(v) => onChange({ product: v, sort: v ? 'best_match' : state.sort === 'best_match' ? 'last_contact' : state.sort })}
        limit={100}
        w={{ base: '100%', sm: 220 }}
      />
      <Select
        label={t('webMore.vendors.city')}
        placeholder={t('webMore.vendors.allCities')}
        searchable
        clearable
        nothingFoundMessage={t('webMore.vendors.noVendorCity')}
        data={cityOptions}
        value={state.city}
        onChange={(v) => onChange({ city: v })}
        limit={100}
        w={{ base: '48%', sm: 180 }}
      />
      <Select
        label={t('webMore.vendors.kind')}
        placeholder={t('app.all')}
        clearable
        data={kindOptions(t)}
        value={state.kind}
        onChange={(v) => onChange({ kind: (v as VendorPageState['kind']) || null })}
        w={{ base: '48%', sm: 170 }}
      />
      <Select
        label={t('webMore.vendors.offeringStatus')}
        placeholder={t('app.all')}
        clearable
        data={[
          { value: 'ai_draft', label: t('webMore.vendors.hasAiDrafts') },
          { value: 'confirmed', label: t('webMore.vendors.hasConfirmed') },
          { value: 'rejected', label: t('webMore.vendors.hasRejected') },
        ]}
        value={state.offeringStatus}
        onChange={(v) => onChange({ offeringStatus: (v as VendorPageState['offeringStatus']) || null })}
        w={{ base: '48%', sm: 170 }}
      />
      <Button
        variant="subtle"
        color="primary"
        size="sm"
        mb={2}
        aria-expanded={moreOpen}
        rightSection={moreOpen ? <IconChevronUp size={14} /> : <IconChevronDown size={14} />}
        onClick={() => setMoreOpen((v) => !v)}
      >
        {moreOpen
          ? t('webSales.leads.fewerFilters')
          : moreActive > 0
            ? t('webSales.leads.moreFiltersN', { n: moreActive })
            : t('webSales.leads.moreFilters')}
      </Button>
      {count > 0 && !moreOpen && clearBtn}
    </Group>
    <Collapse expanded={moreOpen}>
    <Group align="flex-end" wrap="wrap" gap="sm">
      <Select
        label={t('webMore.vendors.verdict')}
        placeholder={t('app.all')}
        clearable
        data={verdictOptions(t)}
        value={state.verdict}
        onChange={(v) => onChange({ verdict: (v as VendorPageState['verdict']) || null })}
        w={{ base: '48%', sm: 170 }}
      />
      <Select
        label={t('webMore.vendors.source')}
        placeholder={t('app.all')}
        clearable
        data={sourceOptions(t)}
        value={state.source}
        onChange={(v) => onChange({ source: (v as VendorPageState['source']) || null })}
        w={{ base: '48%', sm: 160 }}
      />
      <Select
        label={t('webMore.vendors.catalogue')}
        placeholder={t('app.all')}
        clearable
        data={[
          { value: 'true', label: t('webMore.vendors.hasCatalogue') },
          { value: 'false', label: t('webMore.vendors.noCatalogue') },
        ]}
        value={state.hasCatalogue === null ? null : String(state.hasCatalogue)}
        onChange={(v) => onChange({ hasCatalogue: v === 'true' ? true : v === 'false' ? false : null })}
        w={{ base: '48%', sm: 160 }}
      />
      <Select
        label={t('webMore.vendors.sortBy')}
        data={sortOptions}
        value={state.sort === 'best_match' && !state.product ? 'last_contact' : state.sort}
        onChange={(v) => v && onChange({ sort: v as VendorListSort })}
        allowDeselect={false}
        w={{ base: '48%', sm: 170 }}
      />
      <Select
        label={t('webMore.vendors.photos')}
        placeholder={t('app.all')}
        clearable
        data={[
          { value: 'true', label: t('webMore.vendors.withPhotosOnly') },
          { value: 'false', label: t('webMore.vendors.noPhotos') },
        ]}
        value={state.hasPhotos === null ? null : String(state.hasPhotos)}
        onChange={(v) => onChange({ hasPhotos: v === 'true' ? true : v === 'false' ? false : null })}
        w={{ base: '48%', sm: 150 }}
      />
      <Group gap="md" pb={6}>
        <Switch
          size="sm"
          label={t('webMore.vendors.noChatOnly')}
          checked={state.noChat}
          onChange={(e) => onChange({ noChat: e.currentTarget.checked })}
        />
      </Group>
      {count > 0 && clearBtn}
    </Group>
    </Collapse>
    </Stack>
  );
}
