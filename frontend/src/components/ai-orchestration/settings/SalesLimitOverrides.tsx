'use client';

import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useDebouncedValue } from '@mantine/hooks';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Divider,
  Group,
  Modal,
  NumberInput,
  Paper,
  Select,
  Skeleton,
  Stack,
  Table,
  Text,
  TextInput,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconPencil, IconPlus, IconTrash } from '@tabler/icons-react';
import { api } from '@/utils/api';
import { useT, type AppKey } from '@/i18n/app';
import {
  POLICY_KEYS,
  PolicyService,
  type PolicyListItem,
  type PolicyOverview,
  type PolicyValues,
} from '@/services/policy.service';

/**
 * Narrower discount limits under the business-wide one (fix package F1): one list per category, one per
 * product, each with its own limit (and, when set, its own floor and concession steps). The narrowest
 * matching limit wins: product > category > customer type > whole business. The tester asks the backend
 * resolver (GET /policy/explain), the same code the chat gate uses.
 */

type ScopeKind = 'category' | 'product';
type Category = { id: string; name: string; slug: string };
type ProductHit = { id: string; name: string; basePrice?: string | number | null };
type CustomerType = { slug: string; label: string };

type Row = {
  key: string;
  kind: ScopeKind;
  productId: string | null;
  productFamily: string | null;
  customerType: string | null;
  label: string;
  limit: PolicyListItem;
  floor: PolicyValues['price_floor'] | null;
  steps: PolicyValues['concession_schedule'] | null;
  policyIds: string[];
};

type Editing = {
  kind: ScopeKind;
  /** Set when editing an existing row (scope is then fixed). */
  row: Row | null;
  productId: string | null;
  productLabel: string;
  categorySlug: string | null;
  limit: number | '';
  floorMin: number | '';
  steps: string;
};

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));
const money = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const scopeId = (p: { productId: string | null; productFamily: string | null; customerType: string | null }) =>
  `${p.productId ?? ''}|${p.productFamily ?? ''}|${p.customerType ?? ''}`;

function buildRows(o: PolicyOverview): Row[] {
  const active = o.policies.filter((p) => p.isActive && (p.productId || p.productFamily));
  const byScope = new Map<string, PolicyListItem[]>();
  for (const p of active) {
    const k = scopeId(p);
    byScope.set(k, [...(byScope.get(k) ?? []), p]);
  }
  const rows: Row[] = [];
  for (const [key, list] of byScope) {
    const limit = list.find((p) => p.kind === 'discount_limit');
    if (!limit) continue;
    const floor = list.find((p) => p.kind === 'price_floor');
    const steps = list.find((p) => p.kind === 'concession_schedule');
    rows.push({
      key,
      kind: limit.productId ? 'product' : 'category',
      productId: limit.productId,
      productFamily: limit.productFamily,
      customerType: limit.customerType,
      label: limit.productId
        ? (limit.productName ?? limit.productId.slice(0, 8))
        : (limit.categoryName ?? limit.productFamily ?? ''),
      limit,
      floor: floor ? (floor.value as PolicyValues['price_floor']) : null,
      steps: steps ? (steps.value as PolicyValues['concession_schedule']) : null,
      policyIds: list.map((p) => p.id),
    });
  }
  return rows.sort((a, b) => a.label.localeCompare(b.label));
}

const stepsText = (s: number[]) => s.join(', ');
function parseSteps(text: string): number[] | null | 'bad' {
  const t = text.trim();
  if (!t) return null;
  const parts = t.split(/[,\s]+/).filter(Boolean).map(Number);
  if (!parts.length || parts.length > 8 || parts.some((n) => !Number.isFinite(n) || n < 0 || n > 100)) return 'bad';
  for (let i = 1; i < parts.length; i++) if (parts[i] < parts[i - 1]) return 'bad';
  return parts;
}

export function SalesLimitOverrides({ data, canChange }: { data: PolicyOverview; canChange: boolean }) {
  const { t } = useT();
  const qc = useQueryClient();
  const rows = useMemo(() => buildRows(data), [data]);
  const business = data.effective.values;
  const [editing, setEditing] = useState<Editing | null>(null);
  const [removing, setRemoving] = useState<Row | null>(null);

  const cats = useQuery<Category[]>({ queryKey: ['categories'], queryFn: () => api.get('/categories'), staleTime: 60_000 });

  const save = useMutation({
    mutationFn: async (e: Editing) => {
      const steps = parseSteps(e.steps);
      const scope = e.row
        ? { productId: e.row.productId, productFamily: e.row.productFamily, customerType: e.row.customerType }
        : e.kind === 'product'
          ? { productId: e.productId }
          : { productFamily: e.categorySlug };
      return PolicyService.saveScoped({
        scope,
        discountLimitPercent: Number(e.limit),
        ...(e.floorMin !== '' ? { floorMinPrice: Number(e.floorMin) } : e.row?.floor ? { floorMinPrice: null } : {}),
        ...(Array.isArray(steps) ? { steps } : {}),
      });
    },
    onSuccess: (next) => {
      qc.setQueryData(POLICY_KEYS.overview, { policies: next.policies, effective: next.effective, promptSummary: next.promptSummary });
      qc.invalidateQueries({ queryKey: ['policy', 'explain'] });
      setEditing(null);
      notifications.show({ color: 'success', title: t('app.saved'), message: t('webPolicy.scoped.saved') });
    },
    onError: (e) => notifications.show({ color: 'danger', title: t('app.notSaved'), message: errText(e) }),
  });

  const remove = useMutation({
    mutationFn: async (r: Row) => {
      for (const id of r.policyIds) await PolicyService.deactivate(id);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: POLICY_KEYS.overview });
      qc.invalidateQueries({ queryKey: ['policy', 'explain'] });
      setRemoving(null);
      notifications.show({ color: 'success', title: t('app.saved'), message: t('webPolicy.scoped.removed') });
    },
    onError: (e) => notifications.show({ color: 'danger', title: t('app.notSaved'), message: errText(e) }),
  });

  const open = (kind: ScopeKind, row: Row | null = null) =>
    setEditing({
      kind,
      row,
      productId: row?.productId ?? null,
      productLabel: row?.label ?? '',
      categorySlug: row?.productFamily ?? null,
      limit: row ? Number((row.limit.value as { maxPercent?: number })?.maxPercent ?? 0) : '',
      floorMin: row?.floor?.minPrice ?? '',
      steps: row?.steps ? stepsText(row.steps.steps) : '',
    });

  const section = (kind: ScopeKind) => {
    const list = rows.filter((r) => r.kind === kind);
    return (
      <Stack gap="xs">
        <Group justify="space-between" gap="xs">
          <Text fw={600} size="sm">
            {t(kind === 'category' ? 'webPolicy.scoped.categoryTitle' : 'webPolicy.scoped.productTitle')}
          </Text>
          {canChange && (
            <Button size="xs" variant="light" leftSection={<IconPlus size={14} />} onClick={() => open(kind)}>
              {t(kind === 'category' ? 'webPolicy.scoped.addCategory' : 'webPolicy.scoped.addProduct')}
            </Button>
          )}
        </Group>
        {list.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t(kind === 'category' ? 'webPolicy.scoped.emptyCategory' : 'webPolicy.scoped.emptyProduct')}
          </Text>
        ) : (
          <Table.ScrollContainer minWidth={520}>
            <Table verticalSpacing="xs" withRowBorders>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t(kind === 'category' ? 'webPolicy.scoped.colCategory' : 'webPolicy.scoped.colProduct')}</Table.Th>
                  <Table.Th>{t('webPolicy.scoped.colLimit')}</Table.Th>
                  <Table.Th>{t('webPolicy.scoped.colFloor')}</Table.Th>
                  <Table.Th>{t('webPolicy.scoped.colSteps')}</Table.Th>
                  {canChange && <Table.Th />}
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {list.map((r) => (
                  <Table.Tr key={r.key}>
                    <Table.Td>
                      <Group gap={6} wrap="nowrap">
                        <Text size="sm" fw={500} lineClamp={1}>
                          {r.label}
                        </Text>
                        {r.customerType && (
                          <Badge size="xs" variant="light" color="gray" radius="sm">
                            {r.customerType}
                          </Badge>
                        )}
                      </Group>
                    </Table.Td>
                    <Table.Td>
                      <Text size="sm" fw={600}>
                        {(r.limit.value as { maxPercent?: number })?.maxPercent ?? 0}%
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="sm" c={r.floor?.minPrice != null ? undefined : 'dimmed'}>
                        {r.floor?.minPrice != null
                          ? `${money(r.floor.minPrice)}${r.floor.unit ? ` / ${r.floor.unit}` : ''}`
                          : business.price_floor.minPrice != null || business.price_floor.maxPercentBelowList != null
                            ? t('webPolicy.scoped.asBusiness')
                            : '—'}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="sm" c={r.steps ? undefined : 'dimmed'}>
                        {r.steps ? stepsText(r.steps.steps) : t('webPolicy.scoped.asBusiness')}
                      </Text>
                    </Table.Td>
                    {canChange && (
                      <Table.Td>
                        <Group gap={4} justify="flex-end" wrap="nowrap">
                          <Tooltip label={t('webPolicy.scoped.edit')}>
                            <ActionIcon variant="subtle" aria-label={t('webPolicy.scoped.edit')} onClick={() => open(r.kind, r)}>
                              <IconPencil size={16} />
                            </ActionIcon>
                          </Tooltip>
                          <Tooltip label={t('webPolicy.scoped.remove')}>
                            <ActionIcon
                              variant="subtle"
                              color="danger"
                              aria-label={t('webPolicy.scoped.remove')}
                              onClick={() => setRemoving(r)}
                            >
                              <IconTrash size={16} />
                            </ActionIcon>
                          </Tooltip>
                        </Group>
                      </Table.Td>
                    )}
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        )}
      </Stack>
    );
  };

  return (
    <Stack gap="md">
      <Divider label={t('webPolicy.scoped.title')} labelPosition="left" />
      <Text size="sm" c="dimmed">
        {t('webPolicy.scoped.wins')}
      </Text>
      {section('category')}
      {section('product')}
      <LimitTester />

      <EditModal
        editing={editing}
        setEditing={setEditing}
        categories={cats.data ?? []}
        categoriesLoading={cats.isLoading}
        categoriesError={cats.isError}
        saving={save.isPending}
        taken={new Set(rows.map((r) => (r.kind === 'product' ? `p:${r.productId}` : `c:${r.productFamily}`)))}
        onSave={(e) => save.mutate(e)}
      />

      <Modal opened={!!removing} onClose={() => setRemoving(null)} title={t('webPolicy.scoped.removeTitle')} centered>
        <Stack gap="md">
          <Text size="sm">{t('webPolicy.scoped.removeBody', { name: removing?.label ?? '' })}</Text>
          <Group justify="flex-end">
            <Button variant="subtle" onClick={() => setRemoving(null)}>
              {t('app.cancel')}
            </Button>
            <Button color="danger" loading={remove.isPending} onClick={() => removing && remove.mutate(removing)}>
              {t('webPolicy.scoped.remove')}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}

function useProductSearch(term: string) {
  const [debounced] = useDebouncedValue(term.trim(), 300);
  return useQuery<{ items?: ProductHit[] }>({
    queryKey: ['policy', 'product-pick', debounced],
    queryFn: () => api.get('/products', { search: debounced || undefined, limit: 20, page: 1 }),
    staleTime: 30_000,
  });
}

function ProductPicker({
  value,
  label,
  onPick,
}: {
  value: string | null;
  label: string;
  onPick: (p: { id: string; name: string } | null) => void;
}) {
  const { t } = useT();
  const [term, setTerm] = useState(label);
  const q = useProductSearch(term === label ? '' : term);
  const items = q.data?.items ?? [];
  const data = items.map((p) => ({ value: p.id, label: p.name }));
  if (value && !data.some((d) => d.value === value)) data.unshift({ value, label });
  return (
    <Select
      label={t('webPolicy.scoped.pickProduct')}
      placeholder={t('webPolicy.scoped.searchProduct')}
      searchable
      clearable
      data={data}
      value={value}
      searchValue={term}
      onSearchChange={setTerm}
      filter={({ options }) => options}
      nothingFoundMessage={q.isLoading ? t('webPolicy.scoped.searching') : q.isError ? t('webPolicy.scoped.searchError') : t('webPolicy.scoped.noProducts')}
      onChange={(id) => {
        const hit = data.find((d) => d.value === id);
        onPick(id && hit ? { id, name: hit.label } : null);
      }}
    />
  );
}

function EditModal({
  editing,
  setEditing,
  categories,
  categoriesLoading,
  categoriesError,
  saving,
  taken,
  onSave,
}: {
  editing: Editing | null;
  setEditing: (e: Editing | null) => void;
  categories: Category[];
  categoriesLoading: boolean;
  categoriesError: boolean;
  saving: boolean;
  taken: Set<string>;
  onSave: (e: Editing) => void;
}) {
  const { t } = useT();
  // Keep the last content while the dialog animates closed (no empty frame).
  const [shown, setShown] = useState<Editing | null>(editing);
  useEffect(() => {
    if (editing) setShown(editing);
  }, [editing]);
  const e = editing ?? shown;
  const set = (p: Partial<Editing>) => editing && setEditing({ ...editing, ...p });
  const catOptions = useMemo(() => {
    const seen = new Set<string>();
    return categories
      .filter((c) => c.slug && !seen.has(c.slug) && seen.add(c.slug))
      .map((c, _i, all) => ({
        value: c.slug,
        // Two categories with the same name (an old duplicate) are told apart by their short name.
        label:
          all.filter((o) => o.name.trim().toLowerCase() === c.name.trim().toLowerCase()).length > 1
            ? `${c.name} (${c.slug})`
            : c.name,
      }));
  }, [categories]);
  const steps = e ? parseSteps(e.steps) : null;
  const target = e?.kind === 'product' ? e.productId : e?.categorySlug;
  const duplicate = !!e && !e.row && !!target && taken.has(`${e.kind === 'product' ? 'p' : 'c'}:${target}`);
  const limitOk = !!e && e.limit !== '' && Number(e.limit) >= 0 && Number(e.limit) <= 90;
  const ok = !!e && limitOk && !!target && steps !== 'bad' && !duplicate;

  return (
    <Modal
      opened={!!editing}
      onClose={() => setEditing(null)}
      centered
      title={
        e
          ? t(
              (e.row
                ? 'webPolicy.scoped.editTitle'
                : e.kind === 'category'
                  ? 'webPolicy.scoped.addCategory'
                  : 'webPolicy.scoped.addProduct') as AppKey,
            )
          : ''
      }
    >
      {e && (
        <Stack gap="sm">
          {e.row ? (
            <Text size="sm" fw={600}>
              {e.row.label}
            </Text>
          ) : e.kind === 'category' ? (
            categoriesError ? (
              <Alert color="danger" variant="light">
                {t('webPolicy.scoped.categoriesError')}
              </Alert>
            ) : (
              <Select
                label={t('webPolicy.scoped.pickCategory')}
                placeholder={categoriesLoading ? t('webPolicy.scoped.searching') : undefined}
                searchable
                data={catOptions}
                value={e.categorySlug}
                nothingFoundMessage={t('webPolicy.scoped.noCategories')}
                onChange={(v) => set({ categorySlug: v })}
              />
            )
          ) : (
            <ProductPicker
              value={e.productId}
              label={e.productLabel}
              onPick={(p) => set({ productId: p?.id ?? null, productLabel: p?.name ?? '' })}
            />
          )}
          {duplicate && (
            <Text size="xs" c="danger">
              {t('webPolicy.scoped.duplicate')}
            </Text>
          )}
          <NumberInput
            label={t('webPolicy.limit.label')}
            description={t('webPolicy.limit.help')}
            min={0}
            max={90}
            step={0.5}
            decimalScale={2}
            suffix="%"
            value={e.limit}
            onChange={(v) => set({ limit: v === '' ? '' : Math.max(0, Math.min(90, Number(v) || 0)) })}
          />
          <NumberInput
            label={t('webPolicy.floor.min')}
            description={t('webPolicy.scoped.floorHelp')}
            prefix="₹"
            thousandSeparator=","
            min={0}
            value={e.floorMin}
            onChange={(v) => set({ floorMin: v === '' ? '' : Number(v) })}
          />
          <TextInput
            label={t('webPolicy.scoped.stepsLabel')}
            description={t('webPolicy.scoped.stepsHelp')}
            placeholder="0, 35, 65, 100"
            value={e.steps}
            error={steps === 'bad' ? t('webPolicy.scoped.stepsBad') : undefined}
            onChange={(ev) => set({ steps: ev.currentTarget.value })}
          />
          <Group justify="flex-end" mt="xs">
            <Button variant="subtle" onClick={() => setEditing(null)}>
              {t('app.cancel')}
            </Button>
            <Button disabled={!ok} loading={saving} onClick={() => onSave(e)}>
              {t('app.save')}
            </Button>
          </Group>
        </Stack>
      )}
    </Modal>
  );
}

function LimitTester() {
  const { t } = useT();
  const [product, setProduct] = useState<{ id: string; name: string } | null>(null);
  const [customerType, setCustomerType] = useState<string | null>(null);
  const types = useQuery<CustomerType[]>({
    queryKey: ['customer-types'],
    queryFn: () => api.get('/ai/segment-playbooks'),
    retry: false,
    staleTime: 60_000,
  });
  const query = product ? { productId: product.id, customerType: customerType ?? undefined } : null;
  const r = useQuery({
    queryKey: POLICY_KEYS.explain(query),
    queryFn: () => PolicyService.explain(query!),
    enabled: !!query,
    retry: false,
  });
  const d = r.data;
  return (
    <Paper withBorder radius="md" p="md">
      <Stack gap="sm">
        <Box>
          <Text fw={600} size="sm">
            {t('webPolicy.tester.title')}
          </Text>
          <Text size="xs" c="dimmed">
            {t('webPolicy.tester.help')}
          </Text>
        </Box>
        <Group grow align="flex-start" wrap="wrap" gap="sm">
          <Box miw={220}>
            <ProductPicker value={product?.id ?? null} label={product?.name ?? ''} onPick={setProduct} />
          </Box>
          <Select
            miw={200}
            label={t('webPolicy.tester.customerType')}
            placeholder={t('webPolicy.tester.anyCustomer')}
            clearable
            disabled={types.isError}
            data={(types.data ?? []).map((c) => ({ value: c.slug, label: c.label }))}
            value={customerType}
            onChange={setCustomerType}
          />
        </Group>
        {!product ? (
          <Text size="sm" c="dimmed">
            {t('webPolicy.tester.empty')}
          </Text>
        ) : r.isLoading ? (
          <Skeleton height={56} />
        ) : r.isError || !d ? (
          <Alert color="danger" variant="light">
            {t('webPolicy.tester.error')}: {errText(r.error)}
          </Alert>
        ) : (
          <Stack gap={4}>
            <Group gap="xs" align="baseline">
              <Text size="xl" fw={700}>
                {d.discountLimitPercent}%
              </Text>
              <Badge variant="light" radius="sm" color={d.from === 'product' || d.from === 'category' ? 'primary' : 'gray'}>
                {t(`webPolicy.tester.from.${d.from}` as AppKey, {
                  name: d.from === 'category' ? (d.product?.categoryName ?? '') : (d.product?.name ?? ''),
                })}
              </Badge>
            </Group>
            {d.lowestPriceByLimit != null && d.product?.listPrice != null && (
              <Text size="sm" c="dimmed">
                {t('webPolicy.tester.lowest', { list: money(d.product.listPrice), lowest: money(d.lowestPriceByLimit) })}
              </Text>
            )}
            {d.product && !d.product.categoryName && (
              <Text size="xs" c="dimmed">
                {t('webPolicy.tester.noCategory')}
              </Text>
            )}
          </Stack>
        )}
      </Stack>
    </Paper>
  );
}
