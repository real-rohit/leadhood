'use client';

import { useState } from 'react';
import {
  ActionIcon,
  Badge,
  Button,
  Card,
  Group,
  MultiSelect,
  NumberInput,
  Select,
  Stack,
  Switch,
  Text,
  TextInput,
} from '@mantine/core';
import { IconPlus, IconTrash } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import api from '@/utils/api';
import { useT } from '@/i18n/app';

const P = 'webDiscovery';

export type PinRule = { term: string; productId: string; action: 'pin' | 'hide'; expiresAt: string | null };
export type CategoryOverride = {
  category: string;
  photoStrictness?: 'strict' | 'balanced' | 'loose';
  browseOrder?: 'balanced' | 'cheapest' | 'premium';
  budgetFallback?: 'nearest_in_category' | 'cheaper_category' | 'none';
};

export type MerchantFields = {
  pinRules: PinRule[];
  unpricedItems: 'show' | 'hide' | 'price_on_request';
  inStockOnly: boolean;
  searchableFields: string[];
  categoryOverrides: CategoryOverride[];
  photoCheckModel: string;
  spellingModel: string;
  photoCrop: boolean;
  patchEmbeddings: boolean;
  alertOnDrop: boolean;
  alertDropPoints: number;
};

type Props<F extends MerchantFields> = {
  form: F;
  set: <K extends keyof F>(key: K, value: F[K]) => void;
  categories: string[];
  fieldKeys: { key: string; items: number; examples: string[] }[];
  disabled: boolean;
};

/** Gemini models offered for the photo check and spelling help; empty = the org default. */
const MODELS = ['gemini-3.1-flash-lite', 'gemini-3.5-flash', 'gemini-3.8-flash', 'gemini-2.5-flash'];

/**
 * Merchant controls: pin / hide per query term (with expiry), unpriced and out-of-stock items,
 * searchable fields, per-category overrides, the AI models, photo crop / patches and the drop alert.
 */
export function DiscoveryMerchantControls<F extends MerchantFields>({ form, set, categories, fieldKeys, disabled }: Props<F>) {
  const { t: translate } = useT();
  const t = translate as unknown as (key: string, vars?: Record<string, string | number>) => string;
  const [productSearch, setProductSearch] = useState('');
  const [names, setNames] = useState<Record<string, string>>({});
  // Fixed when the card opens: enough to mark ended rules.
  const [now] = useState(() => Date.now());
  const products = useQuery({
    queryKey: ['discovery-rule-products', productSearch],
    queryFn: () =>
      api.get<{ items: { id: string; name: string }[] }>('/products', { search: productSearch, lite: true, limit: 20, isActive: true }),
  });
  const productOptions = [
    ...(products.data?.items || []).map((p) => ({ value: p.id, label: p.name })),
    ...form.pinRules
      .filter((r) => r.productId && !(products.data?.items || []).some((p) => p.id === r.productId))
      .map((r) => ({ value: r.productId, label: names[r.productId] || r.productId.slice(0, 8) })),
  ].filter((o, i, all) => all.findIndex((x) => x.value === o.value) === i);

  const setRule = (i: number, patch: Partial<PinRule>) =>
    set('pinRules', form.pinRules.map((r, j) => (j === i ? { ...r, ...patch } : r)) as F['pinRules']);
  const setOverride = (i: number, patch: Partial<CategoryOverride>) =>
    set('categoryOverrides', form.categoryOverrides.map((o, j) => (j === i ? { ...o, ...patch } : o)) as F['categoryOverrides']);
  const modelData = [{ value: '', label: t(`${P}.model.default`) }, ...MODELS.map((m) => ({ value: m, label: m }))];

  return (
    <Card withBorder radius="md" padding="md">
      <Stack gap="md">
        <Text fw={600}>{t(`${P}.merchant.title`)}</Text>

        <Stack gap="xs">
          <Text size="sm" fw={500}>
            {t(`${P}.pinRules`)}
          </Text>
          <Text size="xs" c="dimmed">
            {t(`${P}.pinRulesHelp`)}
          </Text>
          {form.pinRules.map((r, i) => {
            const expired = !!r.expiresAt && new Date(r.expiresAt).getTime() <= now;
            return (
              <Group key={i} wrap="wrap" align="flex-end" gap="xs">
                <TextInput
                  w={160}
                  label={i === 0 ? t(`${P}.pin.term`) : undefined}
                  placeholder={t(`${P}.pin.termPlaceholder`)}
                  value={r.term}
                  onChange={(e) => setRule(i, { term: e.currentTarget.value })}
                />
                <Select
                  w={110}
                  label={i === 0 ? t(`${P}.pin.action`) : undefined}
                  data={[
                    { value: 'pin', label: t(`${P}.pin.pin`) },
                    { value: 'hide', label: t(`${P}.pin.hide`) },
                  ]}
                  value={r.action}
                  allowDeselect={false}
                  onChange={(v) => v && setRule(i, { action: v as PinRule['action'] })}
                />
                <Select
                  style={{ flex: 1, minWidth: 200 }}
                  label={i === 0 ? t(`${P}.pin.product`) : undefined}
                  searchable
                  data={productOptions}
                  value={r.productId || null}
                  onSearchChange={setProductSearch}
                  filter={({ options }) => options}
                  onChange={(v, opt) => {
                    if (!v) return;
                    setNames((n) => ({ ...n, [v]: opt?.label || v }));
                    setRule(i, { productId: v });
                  }}
                />
                <TextInput
                  w={150}
                  type="date"
                  label={i === 0 ? t(`${P}.pin.expires`) : undefined}
                  value={r.expiresAt ? r.expiresAt.slice(0, 10) : ''}
                  onChange={(e) => {
                    const v = e.currentTarget.value;
                    setRule(i, { expiresAt: v ? new Date(`${v}T23:59:59`).toISOString() : null });
                  }}
                />
                {expired && (
                  <Badge color="gray" variant="light">
                    {t(`${P}.pin.expired`)}
                  </Badge>
                )}
                <ActionIcon
                  variant="subtle"
                  color="danger"
                  size="lg"
                  aria-label={t(`${P}.pin.remove`)}
                  onClick={() => set('pinRules', form.pinRules.filter((_, j) => j !== i) as F['pinRules'])}
                >
                  <IconTrash size={16} />
                </ActionIcon>
              </Group>
            );
          })}
          <Group>
            <Button
              variant="light"
              size="xs"
              leftSection={<IconPlus size={14} />}
              onClick={() => set('pinRules', [...form.pinRules, { term: '', productId: '', action: 'pin', expiresAt: null }] as F['pinRules'])}
            >
              {t(`${P}.pin.add`)}
            </Button>
          </Group>
        </Stack>

        <Select
          label={t(`${P}.unpricedItems`)}
          description={t(`${P}.unpricedItemsHelp`)}
          data={(['show', 'hide', 'price_on_request'] as const).map((v) => ({ value: v, label: t(`${P}.unpricedItems.${v}`) }))}
          value={form.unpricedItems}
          allowDeselect={false}
          onChange={(v) => v && set('unpricedItems', v as F['unpricedItems'])}
          disabled={disabled}
        />
        <Switch
          label={t(`${P}.inStockOnly`)}
          description={t(`${P}.inStockOnlyHelp`)}
          checked={form.inStockOnly}
          onChange={(e) => set('inStockOnly', e.currentTarget.checked as F['inStockOnly'])}
          disabled={disabled}
        />
        <MultiSelect
          label={t(`${P}.searchableFields`)}
          description={t(`${P}.searchableFieldsHelp`)}
          data={[
            ...fieldKeys.map((f) => ({ value: f.key, label: `${f.key} (${f.items}: ${f.examples.slice(0, 2).join(', ')})` })),
            ...form.searchableFields.filter((k) => !fieldKeys.some((f) => f.key === k)).map((k) => ({ value: k, label: k })),
          ]}
          value={form.searchableFields}
          onChange={(v) => set('searchableFields', v as F['searchableFields'])}
          searchable
          disabled={disabled}
        />

        <Stack gap="xs">
          <Text size="sm" fw={500}>
            {t(`${P}.categoryOverrides`)}
          </Text>
          <Text size="xs" c="dimmed">
            {t(`${P}.categoryOverridesHelp`)}
          </Text>
          {form.categoryOverrides.map((o, i) => (
            <Group key={i} wrap="wrap" align="flex-end" gap="xs">
              <Select
                w={180}
                label={i === 0 ? t(`${P}.override.category`) : undefined}
                data={categories}
                value={o.category || null}
                searchable
                onChange={(v) => v && setOverride(i, { category: v })}
              />
              <Select
                w={150}
                label={i === 0 ? t(`${P}.photoStrictness`) : undefined}
                clearable
                placeholder={t(`${P}.override.same`)}
                data={(['strict', 'balanced', 'loose'] as const).map((v) => ({ value: v, label: t(`${P}.photoStrictness.${v}`) }))}
                value={o.photoStrictness || null}
                onChange={(v) => setOverride(i, { photoStrictness: (v || undefined) as CategoryOverride['photoStrictness'] })}
              />
              <Select
                w={150}
                label={i === 0 ? t(`${P}.browseOrder`) : undefined}
                clearable
                placeholder={t(`${P}.override.same`)}
                data={(['balanced', 'cheapest', 'premium'] as const).map((v) => ({ value: v, label: t(`${P}.browseOrder.${v}`) }))}
                value={o.browseOrder || null}
                onChange={(v) => setOverride(i, { browseOrder: (v || undefined) as CategoryOverride['browseOrder'] })}
              />
              <Select
                w={190}
                label={i === 0 ? t(`${P}.budgetFallback`) : undefined}
                clearable
                placeholder={t(`${P}.override.same`)}
                data={(['nearest_in_category', 'cheaper_category', 'none'] as const).map((v) => ({ value: v, label: t(`${P}.budgetFallback.${v}`) }))}
                value={o.budgetFallback || null}
                onChange={(v) => setOverride(i, { budgetFallback: (v || undefined) as CategoryOverride['budgetFallback'] })}
              />
              <ActionIcon
                variant="subtle"
                color="danger"
                size="lg"
                aria-label={t(`${P}.override.remove`)}
                onClick={() => set('categoryOverrides', form.categoryOverrides.filter((_, j) => j !== i) as F['categoryOverrides'])}
              >
                <IconTrash size={16} />
              </ActionIcon>
            </Group>
          ))}
          <Group>
            <Button
              variant="light"
              size="xs"
              leftSection={<IconPlus size={14} />}
              disabled={categories.length === 0}
              onClick={() => set('categoryOverrides', [...form.categoryOverrides, { category: '' }] as F['categoryOverrides'])}
            >
              {t(`${P}.override.add`)}
            </Button>
          </Group>
        </Stack>

        <Select
          label={t(`${P}.photoCheckModel`)}
          description={t(`${P}.photoCheckModelHelp`)}
          data={modelData}
          value={form.photoCheckModel}
          allowDeselect={false}
          onChange={(v) => set('photoCheckModel', (v ?? '') as F['photoCheckModel'])}
          disabled={disabled}
        />
        <Select
          label={t(`${P}.spellingModel`)}
          description={t(`${P}.spellingModelHelp`)}
          data={modelData}
          value={form.spellingModel}
          allowDeselect={false}
          onChange={(v) => set('spellingModel', (v ?? '') as F['spellingModel'])}
          disabled={disabled}
        />
        <Switch
          label={t(`${P}.photoCrop`)}
          description={t(`${P}.photoCropHelp`)}
          checked={form.photoCrop}
          onChange={(e) => set('photoCrop', e.currentTarget.checked as F['photoCrop'])}
          disabled={disabled}
        />
        <Switch
          label={t(`${P}.patchEmbeddings`)}
          description={t(`${P}.patchEmbeddingsHelp`)}
          checked={form.patchEmbeddings}
          onChange={(e) => set('patchEmbeddings', e.currentTarget.checked as F['patchEmbeddings'])}
          disabled={disabled}
        />
        <Group align="flex-end">
          <Switch
            style={{ flex: 1 }}
            label={t(`${P}.alertOnDrop`)}
            description={t(`${P}.alertOnDropHelp`)}
            checked={form.alertOnDrop}
            onChange={(e) => set('alertOnDrop', e.currentTarget.checked as F['alertOnDrop'])}
            disabled={disabled}
          />
          <NumberInput
            w={140}
            label={t(`${P}.alertDropPoints`)}
            value={form.alertDropPoints}
            min={3}
            max={50}
            onChange={(v) => set('alertDropPoints', (Number(v) || 10) as F['alertDropPoints'])}
            disabled={disabled || !form.alertOnDrop}
          />
        </Group>
      </Stack>
    </Card>
  );
}
