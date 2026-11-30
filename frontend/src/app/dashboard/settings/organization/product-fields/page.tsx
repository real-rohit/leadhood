'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  ActionIcon,
  Badge,
  Button,
  Card,
  Group,
  Menu,
  Select,
  Stack,
  Switch,
  TagsInput,
  Text,
  TextInput,
  Title,
  Tooltip,
} from '@mantine/core';
import { IconArrowDown, IconArrowUp, IconChevronDown, IconPlus, IconTrash } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import { OrganizationsService } from '@/services/organizations.service';
import api from '@/utils/api';
import { useT, type AppKey } from '@/i18n/app';

/** Mirrors backend products/product-fields-settings.util.ts. */
type FieldType = 'text' | 'number' | 'select';
type FieldRole = 'name' | 'lot' | 'price';
type ProductField = {
  key?: string;
  label: string;
  type: FieldType;
  required: boolean;
  options?: string[];
  unit?: string;
  role?: FieldRole;
  hint?: string;
  easystoneKey?: string;
};
type FieldList = { fields: ProductField[] };
type LengthUnit = 'mm' | 'cm' | 'in';
/** F4: unit of a thickness written without one (products/units/length-units.util.ts). */
type LengthRule = { defaultUnit: LengthUnit | null; smallBelow: number | null; smallUnit: LengthUnit | null };
type ProductFields = {
  default: FieldList;
  byCategory: Record<string, FieldList>;
  units?: { thickness: LengthRule };
};
const NO_RULE: LengthRule = { defaultUnit: null, smallBelow: null, smallUnit: null };

// Field labels below are saved into the org's settings as written (data, not screen text).
const PRESETS: Record<string, { label: AppKey; list: FieldList }> = {
  stone: {
    label: 'webSettings.productFields.presetStone',
    list: {
      fields: [
        { key: 'product_name', label: 'Stone ka naam', type: 'text', required: true, role: 'name', easystoneKey: 'product_name', hint: 'stone / variety name' },
        { key: 'block_name', label: 'Lot / Block no', type: 'text', required: true, role: 'lot', easystoneKey: 'block_name', hint: 'LOT NO' },
        { key: 'slab_type_name', label: 'Slab type', type: 'text', required: true, easystoneKey: 'slab_type_name' },
        { key: 'slab_dimension', label: 'Size', type: 'text', required: true, unit: 'inch', easystoneKey: 'slab_dimension', hint: 'first SIZE line as written, e.g. "124 X 39"' },
        { key: 'slab_thickness', label: 'Thickness', type: 'text', required: true, easystoneKey: 'slab_thickness', hint: 'like "18 mm"' },
        { key: 'total_slabs', label: 'Total slabs (pics)', type: 'number', required: true, easystoneKey: 'total_slabs', hint: 'PICS / pieces / slabs count' },
        { key: 'price', label: 'Price', type: 'number', required: false, unit: '₹/sq ft', role: 'price', easystoneKey: 'price', hint: 'rate per sq ft — first number of a range' },
        { key: 'color', label: 'Color', type: 'text', required: false, easystoneKey: 'color' },
        { key: 'finish', label: 'Finish', type: 'text', required: false, easystoneKey: 'finish' },
      ],
    },
  },
  general: {
    label: 'webSettings.productFields.presetGeneral',
    list: {
      fields: [
        { key: 'name', label: 'Product name', type: 'text', required: true, role: 'name' },
        { key: 'sku', label: 'SKU / Code', type: 'text', required: false, role: 'lot' },
        { key: 'price', label: 'Price', type: 'number', required: false, unit: '₹', role: 'price' },
        { key: 'unit', label: 'Unit', type: 'text', required: false, hint: 'piece, box, bag, sq ft…' },
        { key: 'stock', label: 'Stock / Quantity', type: 'number', required: false },
        { key: 'description', label: 'Description', type: 'text', required: false },
      ],
    },
  },
};

const EASYSTONE_FIELDS = [
  'product_name',
  'block_name',
  'slab_type_name',
  'slab_dimension',
  'slab_thickness',
  'total_slabs',
  'price',
  'color',
  'finish',
  'total_sq_ft',
  'location',
  'minimum_order_quantity',
];

const copy = (l: FieldList): FieldList => JSON.parse(JSON.stringify(l));

function FieldListEditor({
  value,
  onChange,
  easyStone,
}: {
  value: FieldList;
  onChange: (next: FieldList) => void;
  easyStone: boolean;
}) {
  const fields = value.fields;
  const { t } = useT();
  const setField = (i: number, patch: Partial<ProductField>) =>
    onChange({ fields: fields.map((f, j) => (j === i ? { ...f, ...patch } : f)) });
  const setRole = (i: number, role: FieldRole | undefined) =>
    onChange({
      // One field per role: picking a role here clears it elsewhere.
      fields: fields.map((f, j) => (j === i ? { ...f, role } : role && f.role === role ? { ...f, role: undefined } : f)),
    });
  const move = (i: number, d: -1 | 1) => {
    const next = [...fields];
    const [f] = next.splice(i, 1);
    next.splice(i + d, 0, f);
    onChange({ fields: next });
  };

  return (
    <Stack gap="xs">
      {fields.map((f, i) => (
        <Card key={f.key || i} withBorder radius="md" padding="sm">
          <Group align="flex-end" gap="xs" wrap="wrap">
            <TextInput
              label={t('webSettings.productFields.field')}
              value={f.label}
              onChange={(e) => setField(i, { label: e.currentTarget.value })}
              w={190}
              size="xs"
            />
            <Select
              label={t('webSettings.productFields.type')}
              value={f.type}
              data={[
                { value: 'text', label: t('webSettings.productFields.typeText') },
                { value: 'number', label: t('webSettings.productFields.typeNumber') },
                { value: 'select', label: t('webSettings.productFields.typeSelect') },
              ]}
              onChange={(v) => setField(i, { type: (v as FieldType) || 'text' })}
              allowDeselect={false}
              w={110}
              size="xs"
            />
            <Select
              label={t('webSettings.productFields.special')}
              value={f.role || ''}
              data={[
                { value: '', label: '—' },
                { value: 'name', label: t('webSettings.productFields.roleName') },
                { value: 'lot', label: t('webSettings.productFields.roleLot') },
                { value: 'price', label: t('webSettings.productFields.rolePrice') },
              ]}
              onChange={(v) => setRole(i, (v || undefined) as FieldRole | undefined)}
              allowDeselect={false}
              w={130}
              size="xs"
            />
            <TextInput
              label={t('webSettings.productFields.unit')}
              placeholder="mm, kg, ₹…"
              value={f.unit || ''}
              onChange={(e) => setField(i, { unit: e.currentTarget.value })}
              w={90}
              size="xs"
            />
            {easyStone && (
              <Select
                label={t('webSettings.productFields.esField')}
                placeholder={t('webSettings.productFields.notSent')}
                value={f.easystoneKey || null}
                data={EASYSTONE_FIELDS}
                onChange={(v) => setField(i, { easystoneKey: v || undefined })}
                clearable
                w={170}
                size="xs"
              />
            )}
            <Switch
              label={t('app.required')}
              checked={f.required || f.role === 'name'}
              disabled={f.role === 'name'}
              onChange={(e) => setField(i, { required: e.currentTarget.checked })}
              mb={6}
              size="xs"
            />
            <Group gap={2} ml="auto" mb={2}>
              <ActionIcon variant="subtle" color="neutral" disabled={i === 0} onClick={() => move(i, -1)} aria-label={t('webSettings.productFields.moveUp')}>
                <IconArrowUp size={15} />
              </ActionIcon>
              <ActionIcon variant="subtle" color="neutral" disabled={i === fields.length - 1} onClick={() => move(i, 1)} aria-label={t('webSettings.productFields.moveDown')}>
                <IconArrowDown size={15} />
              </ActionIcon>
              <ActionIcon
                variant="subtle"
                color="danger"
                disabled={fields.length <= 1}
                onClick={() => onChange({ fields: fields.filter((_, j) => j !== i) })}
                aria-label={t('webSettings.productFields.removeField')}
              >
                <IconTrash size={15} />
              </ActionIcon>
            </Group>
          </Group>
          {f.type === 'select' && (
            <TagsInput
              mt="xs"
              size="xs"
              label={t('webSettings.productFields.choices')}
              placeholder={t('webSettings.productFields.choicesPh')}
              value={f.options || []}
              onChange={(options) => setField(i, { options })}
            />
          )}
          <TextInput
            mt="xs"
            size="xs"
            label={t('webSettings.productFields.tip')}
            placeholder={t('webSettings.productFields.tipPh')}
            value={f.hint || ''}
            onChange={(e) => setField(i, { hint: e.currentTarget.value })}
          />
        </Card>
      ))}
      <Group gap="xs">
        <Button
          size="xs"
          variant="light"
          leftSection={<IconPlus size={14} />}
          onClick={() => onChange({ fields: [...fields, { label: '', type: 'text', required: false }] })}
        >
{t('webSettings.productFields.addField')}        </Button>
        <Menu shadow="md">
          <Menu.Target>
            <Button size="xs" variant="subtle" color="neutral" rightSection={<IconChevronDown size={14} />}>
              {t('webSettings.productFields.preset')}
            </Button>
          </Menu.Target>
          <Menu.Dropdown>
            {Object.entries(PRESETS).map(([id, p]) => (
              <Menu.Item key={id} onClick={() => onChange(copy(p.list))}>
                {t(p.label)}
              </Menu.Item>
            ))}
          </Menu.Dropdown>
        </Menu>
      </Group>
    </Stack>
  );
}

export default function ProductFieldsPage() {
  const queryClient = useQueryClient();
  const { t } = useT();
  const { data: settings, isLoading } = useQuery({
    queryKey: ['org-settings'],
    queryFn: OrganizationsService.getSettings,
  });
  const { data: categories = [] } = useQuery({
    queryKey: ['categories'],
    queryFn: () => api.get<Array<{ id: string; name: string }>>('/categories'),
  });
  const easyStone = !!settings?.externalIntegrations?.blockBot?.enabled;

  const [form, setForm] = useState<ProductFields>({ default: copy(PRESETS.stone.list), byCategory: {} });
  const [openCategory, setOpenCategory] = useState<string | null>(null);

  useEffect(() => {
    if (settings?.productFields) setForm(settings.productFields as ProductFields);
  }, [settings]);

  const ownCount = Object.keys(form.byCategory).length;
  const sortedCategories = useMemo(() => [...categories].sort((a, b) => a.name.localeCompare(b.name)), [categories]);

  const setCategoryMode = (id: string, own: boolean) =>
    setForm((f) => {
      const byCategory = { ...f.byCategory };
      if (own) byCategory[id] = copy(f.default);
      else delete byCategory[id];
      return { ...f, byCategory };
    });

  const save = useMutation({
    mutationFn: () => {
      const blank = [form.default, ...Object.values(form.byCategory)].some((l) => l.fields.some((f) => !f.label.trim()));
      if (blank) throw new Error(t('webSettings.productFields.needName'));
      return OrganizationsService.updateSettings({ productFields: form });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['org-settings'] });
      notifications.show({ color: 'primary', message: t('webSettings.productFields.saved') });
    },
    onError: (err: any) =>
      notifications.show({
        color: 'danger',
        title: t('app.notSaved'),
        message: err?.response?.data?.message || err?.message || t('app.tryAgain'),
      }),
  });

  return (
    <Stack gap="md">
      <div>
        <Title order={3}>{t('webSettings.productFields.title')}</Title>
        <Text size="sm" c="dimmed">
          {easyStone
            ? t('webSettings.productFields.subtitleEs')
            : t('webSettings.productFields.subtitleCrm')}
        </Text>
      </div>

      <Card withBorder radius="md" padding="md">
        <Stack gap="sm">
          <div>
            <Text fw={600}>{t('webSettings.productFields.everyCat')}</Text>
            <Text size="xs" c="dimmed">
              {t('webSettings.productFields.everyCatHelp')}
            </Text>
          </div>
          <FieldListEditor
            value={form.default}
            onChange={(next) => setForm((f) => ({ ...f, default: next }))}
            easyStone={easyStone}
          />
        </Stack>
      </Card>

      <Card withBorder radius="md" padding="md">
        <Stack gap="sm">
          <div>
            <Group gap="xs">
              <Text fw={600}>{t('webSettings.productFields.ownTitle')}</Text>
              <Badge variant="light" color={ownCount ? 'primary' : 'neutral'}>
                {ownCount ? t('webSettings.productFields.nCustom', { n: ownCount }) : t('webSettings.productFields.allSame')}
              </Badge>
            </Group>
            <Text size="xs" c="dimmed">
              {t('webSettings.productFields.ownHelp')}
            </Text>
          </div>
          {sortedCategories.length === 0 && (
            <Text size="sm" c="dimmed">
              {t('webSettings.productFields.noCats')}
            </Text>
          )}
          {sortedCategories.map((c) => {
            const own = form.byCategory[c.id];
            return (
              <Card key={c.id} withBorder radius="md" padding="xs">
                <Group justify="space-between" wrap="nowrap">
                  <Text size="sm" fw={500}>
                    {c.name}
                  </Text>
                  <Group gap="xs" wrap="nowrap">
                    <Select
                      size="xs"
                      w={170}
                      value={own ? 'own' : 'default'}
                      data={[
                        { value: 'default', label: t('webSettings.productFields.sameAbove') },
                        { value: 'own', label: t('webSettings.productFields.itsOwn') },
                      ]}
                      allowDeselect={false}
                      onChange={(v) => {
                        setCategoryMode(c.id, v === 'own');
                        if (v === 'own') setOpenCategory(c.id);
                      }}
                    />
                    {own && (
                      <Tooltip label={openCategory === c.id ? t('webSettings.productFields.hideFields') : t('webSettings.productFields.editFields')}>
                        <Button
                          size="xs"
                          variant="subtle"
                          onClick={() => setOpenCategory((o) => (o === c.id ? null : c.id))}
                        >
                          {openCategory === c.id ? t('webSettings.onboarding.hide') : t('webSettings.productFields.editN', { n: own.fields.length })}
                        </Button>
                      </Tooltip>
                    )}
                  </Group>
                </Group>
                {own && openCategory === c.id && (
                  <div style={{ marginTop: 10 }}>
                    <FieldListEditor
                      value={own}
                      onChange={(next) =>
                        setForm((f) => ({ ...f, byCategory: { ...f.byCategory, [c.id]: next } }))
                      }
                      easyStone={easyStone}
                    />
                  </div>
                )}
              </Card>
            );
          })}
        </Stack>
      </Card>

      <Card withBorder radius="md" padding="md">
        <Stack gap="sm">
          <div>
            <Text fw={600}>{t('webSettings.productFields.unitsTitle')}</Text>
            <Text size="xs" c="dimmed">
              {t('webSettings.productFields.unitsHelp')}
            </Text>
          </div>
          {(() => {
            const rule = form.units?.thickness ?? NO_RULE;
            const unitData = [
              { value: '', label: t('webSettings.productFields.unitNotSet') },
              { value: 'mm', label: 'mm' },
              { value: 'cm', label: 'cm' },
              { value: 'in', label: t('webSettings.productFields.unitInch') },
            ];
            const setRule = (patch: Partial<LengthRule>) =>
              setForm((f) => ({ ...f, units: { thickness: { ...(f.units?.thickness ?? NO_RULE), ...patch } } }));
            return (
              <Group gap="sm" align="flex-end" wrap="wrap">
                <Select
                  label={t('webSettings.productFields.thicknessDefault')}
                  data={unitData}
                  value={rule.defaultUnit ?? ''}
                  allowDeselect={false}
                  w={200}
                  onChange={(v) => setRule({ defaultUnit: (v || null) as LengthUnit | null })}
                />
                <TextInput
                  label={t('webSettings.productFields.smallBelow')}
                  description={t('webSettings.productFields.smallBelowHelp')}
                  value={rule.smallBelow === null ? '' : String(rule.smallBelow)}
                  w={220}
                  onChange={(e) => {
                    const n = Number(e.currentTarget.value);
                    setRule({ smallBelow: e.currentTarget.value.trim() && n > 0 ? n : null });
                  }}
                />
                <Select
                  label={t('webSettings.productFields.smallUnit')}
                  data={unitData}
                  value={rule.smallUnit ?? ''}
                  allowDeselect={false}
                  disabled={rule.smallBelow === null}
                  w={200}
                  onChange={(v) => setRule({ smallUnit: (v || null) as LengthUnit | null })}
                />
              </Group>
            );
          })()}
        </Stack>
      </Card>

      <Group>
        <Button onClick={() => save.mutate()} loading={save.isPending} disabled={isLoading}>
          {t('webSettings.productFields.save')}
        </Button>
      </Group>
    </Stack>
  );
}
