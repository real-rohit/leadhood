'use client';

import React, { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import {
  ActionIcon,
  Badge,
  Button,
  Card,
  Group,
  Menu,
  MultiSelect,
  NumberInput,
  Select,
  Stack,
  Switch,
  Text,
  TextInput,
  Textarea,
} from '@mantine/core';
import { IconArrowDown, IconArrowUp, IconPlus, IconSparkles, IconTrash } from '@tabler/icons-react';
import { BLOCK_LABELS, SiteBlock, SiteCta, SitesService } from '@/services/sites.service';
import { LAYOUT_OPTIONS, type SectionLayouts } from '@/components/site/site-styles';
import { MarketingMaterialsService } from '@/services/marketing-materials.service';
import { SiteFormsService } from '@/services/site-forms.service';
import { useT, type AppKey } from '@/i18n/app';

type Props = { blocks: SiteBlock[]; onChange: (blocks: SiteBlock[]) => void };

const NEW_BLOCK: Record<string, Record<string, unknown>> = {
  hero: { heading: 'Your headline', subheading: '', primaryCta: { label: 'Chat on WhatsApp', action: 'whatsapp' } },
  text: { heading: '', body: '' },
  features: { heading: 'Why choose us', items: [{ title: '', text: '' }] },
  products: { heading: 'Our products', source: 'featured', limit: 8, showPrices: true },
  gallery: { heading: 'Gallery', materialIds: [], limit: 8 },
  testimonials: { heading: 'What customers say', limit: 6 },
  projects: { heading: 'Recent work', limit: 4 },
  faq: { heading: 'Questions we get asked', items: [{ q: '', a: '' }] },
  stats: { items: [{ value: '', label: '' }] },
  cta: { heading: 'Have a question?', text: '', cta: { label: 'Chat on WhatsApp', action: 'whatsapp' } },
  contact: { heading: 'Get in touch', showForm: true, showMap: true, showHours: true },
  form: { heading: 'Get a quote', text: '', formId: '' },
  cta_buttons: { heading: 'Talk to us', text: '', buttons: [{ label: 'Call us', action: 'call' }, { label: 'Chat on WhatsApp', action: 'whatsapp' }] },
  specs: { heading: 'Specifications', columns: ['Product', 'Finish', 'Sizes'], rows: [['', '', '']], note: '' },
  applications: { heading: 'Where it is used', items: [{ title: '', text: '' }] },
  portfolio: { heading: 'Our projects', items: [{ title: '', location: '', text: '', materialIds: [] }] },
  story: { heading: 'How it works', items: [{ label: '1', title: '', text: '' }] },
};

const newId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `b-${Date.now()}-${Math.random().toString(36).slice(2)}`;

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const arr = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);

/** CTA block picker (workstream D): ready button sections to drop on a page. */
const CTA_PRESETS: { key: 'callWa' | 'quote' | 'brochure' | 'stickyBar'; block: Record<string, unknown> }[] = [
  { key: 'callWa', block: { type: 'cta_buttons', heading: 'Talk to us', buttons: [{ label: 'Call us', action: 'call' }, { label: 'Chat on WhatsApp', action: 'whatsapp' }] } },
  { key: 'quote', block: { type: 'cta_buttons', heading: 'Get a quote today', buttons: [{ label: 'Get a quote', action: 'form' }] } },
  { key: 'brochure', block: { type: 'cta_buttons', heading: 'Our catalogue', buttons: [{ label: 'Download brochure', action: 'download', href: '' }] } },
  { key: 'stickyBar', block: { type: 'cta_buttons', variant: 'sticky', buttons: [{ label: 'Call', action: 'call' }, { label: 'WhatsApp', action: 'whatsapp' }, { label: 'Get a quote', action: 'form' }] } },
];

function useFormOptions() {
  const { data } = useQuery({ queryKey: ['site-forms'], queryFn: () => SiteFormsService.list() });
  return (data?.forms ?? []).filter((f) => f.status === 'active').map((f) => ({ value: f.id, label: f.name }));
}

function CtaFields({ value, onChange, label }: { value?: SiteCta; onChange: (v: SiteCta | undefined) => void; label: string }) {
  const { t } = useT();
  const formOptions = useFormOptions();
  return (
    <Group grow align="flex-end">
      <TextInput
        label={label}
        placeholder={t('webMore.website.btnTextPh')}
        value={value?.label ?? ''}
        onChange={(e) => {
          const text = e.currentTarget.value;
          onChange(text ? { action: 'whatsapp', ...value, label: text } : undefined);
        }}
      />
      <Select
        label={t('webMore.website.opens')}
        disabled={!value}
        value={value?.action ?? 'whatsapp'}
        onChange={(a) => value && onChange({ ...value, action: (a as SiteCta['action']) || 'whatsapp' })}
        data={[
          { value: 'whatsapp', label: t('webMore.website.oWhatsapp') },
          { value: 'call', label: t('webMore.website.oCall') },
          { value: 'form', label: t('webMore.website.oForm') },
          { value: 'link', label: t('webMore.website.oLink') },
          { value: 'download', label: t('webSiteForms.cta.oDownload') },
        ]}
      />
      {value?.action === 'form' && formOptions.length > 0 && (
        <Select
          label={t('webSiteForms.cta.whichForm')}
          placeholder={t('webSiteForms.cta.firstForm')}
          clearable
          data={formOptions}
          value={value.formId ?? null}
          onChange={(id) => onChange({ ...value, formId: id || undefined })}
        />
      )}
      {value?.action === 'download' && (
        <TextInput
          label={t('webSiteForms.cta.fileLink')}
          placeholder="https://…/brochure.pdf"
          value={value.href ?? ''}
          onChange={(e) => onChange({ ...value, href: e.currentTarget.value })}
        />
      )}
      {value?.action === 'link' && (
        <TextInput
          label={t('webMore.website.link')}
          placeholder="/products or https://…"
          value={value.href ?? ''}
          onChange={(e) => onChange({ ...value, href: e.currentTarget.value })}
        />
      )}
    </Group>
  );
}

function ListFields<T extends Record<string, string>>({
  items,
  fields,
  onChange,
  max,
  addLabel,
}: {
  items: T[];
  fields: { key: keyof T & string; label: string; long?: boolean }[];
  onChange: (items: T[]) => void;
  max: number;
  addLabel: string;
}) {
  const { t } = useT();
  const blank = Object.fromEntries(fields.map((f) => [f.key, ''])) as T;
  return (
    <Stack gap="xs">
      {items.map((item, i) => (
        <Group key={i} align="flex-start" wrap="nowrap" gap="xs">
          <Stack gap={4} style={{ flex: 1 }}>
            {fields.map((f) =>
              f.long ? (
                <Textarea
                  key={f.key}
                  size="xs"
                  placeholder={f.label}
                  autosize
                  minRows={2}
                  value={item[f.key] ?? ''}
                  onChange={(e) => onChange(items.map((it, j) => (j === i ? { ...it, [f.key]: e.currentTarget.value } : it)))}
                />
              ) : (
                <TextInput
                  key={f.key}
                  size="xs"
                  placeholder={f.label}
                  value={item[f.key] ?? ''}
                  onChange={(e) => onChange(items.map((it, j) => (j === i ? { ...it, [f.key]: e.currentTarget.value } : it)))}
                />
              ),
            )}
          </Stack>
          <ActionIcon variant="subtle" color="gray" aria-label={t('app.remove')} onClick={() => onChange(items.filter((_, j) => j !== i))}>
            <IconTrash size={14} />
          </ActionIcon>
        </Group>
      ))}
      {items.length < max && (
        <Button size="xs" variant="subtle" leftSection={<IconPlus size={12} />} onClick={() => onChange([...items, { ...blank }])}>
          {addLabel}
        </Button>
      )}
    </Stack>
  );
}

type PhotoItem = Record<string, unknown> & { title?: string };

/** Items with text fields and a photo (or several) from the marketing library (G3.3). */
function PhotoItems({
  items,
  fields,
  photos,
  multiple,
  onChange,
  max,
  addLabel,
  blank,
}: {
  items: PhotoItem[];
  fields: { key: string; label: string; long?: boolean }[];
  photos: { value: string; label: string }[];
  multiple?: boolean;
  onChange: (items: PhotoItem[]) => void;
  max: number;
  addLabel: string;
  blank: PhotoItem;
}) {
  const { t } = useT();
  const setItem = (i: number, patch: PhotoItem) => onChange(items.map((it, j) => (j === i ? { ...it, ...patch } : it)));
  return (
    <Stack gap="xs">
      {items.map((item, i) => (
        <Card key={i} withBorder radius="sm" p="xs">
          <Group align="flex-start" wrap="nowrap" gap="xs">
            <Stack gap={4} style={{ flex: 1 }}>
              {fields.map((f) =>
                f.long ? (
                  <Textarea key={f.key} size="xs" placeholder={f.label} autosize minRows={2} value={str(item[f.key])} onChange={(e) => setItem(i, { [f.key]: e.currentTarget.value })} />
                ) : (
                  <TextInput key={f.key} size="xs" placeholder={f.label} value={str(item[f.key])} onChange={(e) => setItem(i, { [f.key]: e.currentTarget.value })} />
                ),
              )}
              {multiple ? (
                <MultiSelect size="xs" placeholder={t('webMore.website.pickPhotos')} data={photos} searchable maxValues={6} value={arr<string>(item.materialIds)} onChange={(ids) => setItem(i, { materialIds: ids })} />
              ) : (
                <Select size="xs" clearable searchable placeholder={t('webMore.products.noPhoto')} data={photos} value={str(item.materialId) || null} onChange={(v) => setItem(i, { materialId: v || undefined })} />
              )}
            </Stack>
            <ActionIcon variant="subtle" color="gray" aria-label={t('app.remove')} onClick={() => onChange(items.filter((_, j) => j !== i))}>
              <IconTrash size={14} />
            </ActionIcon>
          </Group>
        </Card>
      ))}
      {items.length < max && (
        <Button size="xs" variant="subtle" leftSection={<IconPlus size={12} />} onClick={() => onChange([...items, { ...blank }])}>
          {addLabel}
        </Button>
      )}
    </Stack>
  );
}

/** A small table editor: column names on top, one row per product (G3.3). */
export function SpecsTable({ columns, rows, onChange }: { columns: string[]; rows: string[][]; onChange: (p: { columns?: string[]; rows?: string[][] }) => void }) {
  const { t } = useT();
  const cell = (r: number, c: number, v: string) =>
    onChange({ rows: rows.map((row, i) => (i === r ? columns.map((_, j) => (j === c ? v : row[j] ?? '')) : row)) });
  return (
    <Stack gap={4}>
      <Group gap={4} wrap="nowrap">
        {columns.map((col, c) => (
          <TextInput
            key={c}
            size="xs"
            style={{ flex: 1 }}
            fw={600}
            value={col}
            aria-label={t('webMore.website.specColumn')}
            onChange={(e) => onChange({ columns: columns.map((x, j) => (j === c ? e.currentTarget.value : x)) })}
          />
        ))}
        <ActionIcon
          variant="subtle"
          color="gray"
          disabled={columns.length >= 6}
          aria-label={t('webMore.website.specAddColumn')}
          onClick={() => onChange({ columns: [...columns, ''], rows: rows.map((r) => [...r, '']) })}
        >
          <IconPlus size={14} />
        </ActionIcon>
      </Group>
      {rows.map((row, r) => (
        <Group key={r} gap={4} wrap="nowrap">
          {columns.map((_, c) => (
            <TextInput key={c} size="xs" style={{ flex: 1 }} value={row[c] ?? ''} placeholder={c ? t('webMore.website.specAskUs') : ''} onChange={(e) => cell(r, c, e.currentTarget.value)} />
          ))}
          <ActionIcon variant="subtle" color="gray" aria-label={t('app.remove')} onClick={() => onChange({ rows: rows.filter((_, i) => i !== r) })}>
            <IconTrash size={14} />
          </ActionIcon>
        </Group>
      ))}
      {rows.length < 40 && (
        <Group>
          <Button size="xs" variant="subtle" leftSection={<IconPlus size={12} />} onClick={() => onChange({ rows: [...rows, columns.map(() => '')] })}>
            {t('webMore.website.specAddRow')}
          </Button>
        </Group>
      )}
    </Stack>
  );
}

function ProductPicker({ value, onChange }: { value: string[]; onChange: (ids: string[]) => void }) {
  const { t } = useT();
  const [q, setQ] = useState('');
  const [known, setKnown] = useState<Record<string, string>>({});
  const { data = [] } = useQuery({
    queryKey: ['site-products', q],
    queryFn: () => SitesService.products(q),
  });
  const options = [
    ...value.map((id) => ({ value: id, label: known[id] ?? data.find((p) => p.id === id)?.name ?? t('webMore.broadcasts.selectedProduct') })),
    ...data.filter((p) => !value.includes(p.id)).map((p) => ({ value: p.id, label: p.name })),
  ];
  return (
    <MultiSelect
      label={t('webMore.catalogs.products')}
      placeholder={t('webMore.social.vSearchCatalog')}
      searchable
      searchValue={q}
      onSearchChange={setQ}
      filter={({ options: o }) => o}
      data={options}
      value={value}
      maxValues={24}
      onChange={(ids) => {
        const names = Object.fromEntries(data.map((p) => [p.id, p.name]));
        setKnown((k) => ({ ...k, ...names }));
        onChange(ids);
      }}
    />
  );
}

/** Edits one page's blocks. Everything is re-validated by the API on save. */
export function BlockEditor({ blocks, onChange }: Props) {
  const { t } = useT();
  const formOptions = useFormOptions();
  const { data: materials = [] } = useQuery({
    queryKey: ['marketing-materials'],
    queryFn: () => MarketingMaterialsService.list(),
  });
  const { data: categories = [] } = useQuery({
    queryKey: ['site-categories'],
    queryFn: () => SitesService.categories(),
  });
  const imageOptions = materials
    .filter((m) => m.mediaType === 'image')
    .map((m) => ({ value: m.id, label: m.name }));

  // Ready sections for the business's industry (G3.3), added to this page; nothing is saved yet.
  const pack = useMutation({
    mutationFn: () => SitesService.industryPack(),
    onSuccess: (r) => {
      const have = new Set(blocks.map((b) => b.type));
      const add = r.blocks.filter((b) => !have.has(b.type)).map((b) => ({ ...b, id: newId() }));
      if (!add.length) {
        notifications.show({ message: t('webMore.website.industryAlreadyThere') });
        return;
      }
      onChange([...blocks, ...add].slice(0, 30));
      notifications.show({ message: t('webMore.website.industryAdded', { n: add.length }) });
    },
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });

  const update = (i: number, patch: Record<string, unknown>) =>
    onChange(blocks.map((b, j) => (j === i ? { ...b, ...patch } : b)));
  const move = (i: number, dir: -1 | 1) => {
    const next = [...blocks];
    const [b] = next.splice(i, 1);
    next.splice(i + dir, 0, b);
    onChange(next);
  };

  const blockLabel = (type: string) => t(`webSiteForms.blockType.${type}` as AppKey) || BLOCK_LABELS[type] || type;

  const fields = (b: SiteBlock, i: number) => {
    const set = (patch: Record<string, unknown>) => update(i, patch);
    const heading = (
      <TextInput label={t('webMore.website.heading')} value={str(b.heading)} onChange={(e) => set({ heading: e.currentTarget.value })} />
    );
    switch (b.type) {
      case 'hero':
        return (
          <>
            {heading}
            <Textarea label={t('webMore.website.subHeading')} autosize minRows={2} value={str(b.subheading)} onChange={(e) => set({ subheading: e.currentTarget.value })} />
            <Select
              label={t('webMore.media.photo')}
              placeholder={t('webMore.products.noPhoto')}
              clearable
              data={imageOptions}
              value={str(b.materialId) || null}
              onChange={(v) => set({ materialId: v || undefined })}
            />
            <CtaFields label={t('webMore.website.mainButton')} value={b.primaryCta as SiteCta | undefined} onChange={(v) => set({ primaryCta: v })} />
            <CtaFields label={t('webMore.website.secondButton')} value={b.secondaryCta as SiteCta | undefined} onChange={(v) => set({ secondaryCta: v })} />
          </>
        );
      case 'text':
        return (
          <>
            {heading}
            <Textarea label={t('webMore.website.text')} autosize minRows={4} value={str(b.body)} onChange={(e) => set({ body: e.currentTarget.value })} />
          </>
        );
      case 'features':
        return (
          <>
            {heading}
            <ListFields
              items={arr<{ title: string; text: string }>(b.items)}
              fields={[{ key: 'title', label: t('webMore.website.fTitle') }, { key: 'text', label: t('webMore.website.fShortDesc'), long: true }]}
              onChange={(items) => set({ items })}
              max={8}
              addLabel={t('webMore.website.addHighlight')}
            />
          </>
        );
      case 'products':
        return (
          <>
            {heading}
            <Select
              label={t('webMore.website.whichProducts')}
              value={str(b.source) || 'featured'}
              onChange={(v) => set({ source: v || 'featured' })}
              data={[
                { value: 'featured', label: t('webMore.website.pFeatured') },
                { value: 'category', label: t('webMore.website.pCategory') },
                { value: 'pick', label: t('webMore.website.pPick') },
              ]}
            />
            {b.source === 'category' && (
              <Select
                label={t('webMore.products.category')}
                data={categories.map((c) => ({ value: c.id, label: c.name }))}
                value={str(b.categoryId) || null}
                onChange={(v) => set({ categoryId: v || undefined })}
                searchable
              />
            )}
            {b.source === 'pick' && <ProductPicker value={arr<string>(b.productIds)} onChange={(ids) => set({ productIds: ids })} />}
            <Group grow>
              <NumberInput label={t('webMore.website.howMany')} min={1} max={24} value={Number(b.limit) || 8} onChange={(v) => set({ limit: Number(v) || 8 })} />
              <Switch mt="lg" label={t('webMore.catalogs.showPrices')} checked={b.showPrices !== false} onChange={(e) => set({ showPrices: e.currentTarget.checked })} />
            </Group>
          </>
        );
      case 'gallery':
        return (
          <>
            {heading}
            <MultiSelect
              label={t('webMore.productParts.photos')}
              description={t('webMore.social.vPhotosHelp')}
              data={imageOptions}
              value={arr<string>(b.materialIds)}
              onChange={(ids) => set({ materialIds: ids })}
              searchable
              maxValues={24}
            />
            <NumberInput label={t('webMore.website.howManyAuto')} min={1} max={24} value={Number(b.limit) || 8} onChange={(v) => set({ limit: Number(v) || 8 })} />
          </>
        );
      case 'testimonials':
      case 'projects':
        return (
          <>
            {heading}
            <NumberInput label={t('webMore.website.howMany')} min={1} max={12} value={Number(b.limit) || 4} onChange={(v) => set({ limit: Number(v) || 4 })} />
            <Text size="xs" c="dimmed">
              {b.type === 'projects' ? t('webMore.website.pulledCases') : t('webMore.website.pulledTestimonials')}
            </Text>
          </>
        );
      case 'faq':
        return (
          <>
            {heading}
            <ListFields
              items={arr<{ q: string; a: string }>(b.items)}
              fields={[{ key: 'q', label: t('webMore.website.question') }, { key: 'a', label: t('webMore.website.answer'), long: true }]}
              onChange={(items) => set({ items })}
              max={20}
              addLabel={t('webMore.website.addQuestion')}
            />
          </>
        );
      case 'stats':
        return (
          <ListFields
            items={arr<{ value: string; label: string }>(b.items)}
            fields={[{ key: 'value', label: t('webMore.website.numberEg') }, { key: 'label', label: t('webMore.website.whatCounts') }]}
            onChange={(items) => set({ items })}
            max={6}
            addLabel={t('webMore.website.addNumber')}
          />
        );
      case 'cta':
        return (
          <>
            {heading}
            <Textarea label={t('webMore.website.text')} autosize minRows={2} value={str(b.text)} onChange={(e) => set({ text: e.currentTarget.value })} />
            <CtaFields label={t('webMore.website.button')} value={b.cta as SiteCta | undefined} onChange={(v) => set({ cta: v })} />
          </>
        );
      case 'form':
        return (
          <>
            <Select
              label={t('webSiteForms.block.form')}
              placeholder={t('webSiteForms.block.pickForm')}
              data={formOptions}
              value={str(b.formId) || null}
              onChange={(id) => set({ formId: id ?? '' })}
              error={!str(b.formId) ? t('webSiteForms.block.needForm') : undefined}
            />
            {heading}
            <Textarea label={t('webMore.website.text')} autosize minRows={2} value={str(b.text)} onChange={(e) => set({ text: e.currentTarget.value })} />
            <Select
              label={t('webMore.website.layout')}
              allowDeselect={false}
              data={[
                { value: 'card', label: t('webSiteForms.block.layoutCard') },
                { value: 'split', label: t('webSiteForms.block.layoutSplit') },
              ]}
              value={str(b.variant) || 'card'}
              onChange={(v) => set({ variant: v === 'card' ? undefined : v })}
            />
            <Text size="xs" c="dimmed">
              {t('webSiteForms.block.formHelp')}{' '}
              <a href="/dashboard/website/forms">{t('webSiteForms.block.manageForms')}</a>
            </Text>
          </>
        );
      case 'cta_buttons': {
        const buttons = arr<SiteCta>(b.buttons);
        return (
          <>
            {heading}
            <Textarea label={t('webMore.website.text')} autosize minRows={1} value={str(b.text)} onChange={(e) => set({ text: e.currentTarget.value })} />
            {buttons.map((btn, k) => (
              <Group key={k} align="flex-end" wrap="nowrap" gap="xs">
                <div style={{ flex: 1 }}>
                  <CtaFields
                    label={t('webSiteForms.cta.buttonN', { n: k + 1 })}
                    value={btn}
                    onChange={(v) => set({ buttons: v ? buttons.map((x, j) => (j === k ? v : x)) : buttons.filter((_, j) => j !== k) })}
                  />
                </div>
                <ActionIcon variant="subtle" color="red" aria-label={t('webMore.website.removeBlock')} onClick={() => set({ buttons: buttons.filter((_, j) => j !== k) })}>
                  <IconTrash size={14} />
                </ActionIcon>
              </Group>
            ))}
            {buttons.length < 4 && (
              <Button variant="subtle" size="xs" leftSection={<IconPlus size={12} />} onClick={() => set({ buttons: [...buttons, { label: t('webSiteForms.cta.newButton'), action: 'whatsapp' }] })}>
                {t('webSiteForms.cta.addButton')}
              </Button>
            )}
            <Select
              label={t('webMore.website.layout')}
              allowDeselect={false}
              data={[
                { value: 'row', label: t('webSiteForms.cta.layoutRow') },
                { value: 'stacked', label: t('webSiteForms.cta.layoutStacked') },
                { value: 'sticky', label: t('webSiteForms.cta.layoutSticky') },
              ]}
              value={str(b.variant) || 'row'}
              onChange={(v) => set({ variant: v === 'row' ? undefined : v })}
            />
          </>
        );
      }
      case 'contact':
        return (
          <>
            {heading}
            <Group>
              <Switch label={t('webMore.website.oForm')} checked={b.showForm !== false} onChange={(e) => set({ showForm: e.currentTarget.checked })} />
              <Switch label={t('webMore.website.mapLink')} checked={b.showMap !== false} onChange={(e) => set({ showMap: e.currentTarget.checked })} />
              <Switch label={t('webMore.website.hours')} checked={b.showHours !== false} onChange={(e) => set({ showHours: e.currentTarget.checked })} />
            </Group>
            <Text size="xs" c="dimmed">
              {t('webMore.website.contactHelp')}
            </Text>
          </>
        );
      case 'specs':
        return (
          <>
            {heading}
            <SpecsTable columns={arr<string>(b.columns)} rows={arr<string[]>(b.rows)} onChange={set} />
            <TextInput label={t('webMore.website.specNote')} value={str(b.note)} onChange={(e) => set({ note: e.currentTarget.value })} />
            <Text size="xs" c="dimmed">
              {t('webMore.website.specHelp')}
            </Text>
          </>
        );
      case 'applications':
        return (
          <>
            {heading}
            <PhotoItems
              items={arr<PhotoItem>(b.items)}
              fields={[{ key: 'title', label: t('webMore.website.fTitle') }, { key: 'text', label: t('webMore.website.fShortDesc') }]}
              photos={imageOptions}
              onChange={(items) => set({ items })}
              max={8}
              addLabel={t('webMore.website.addUse')}
              blank={{ title: '', text: '' }}
            />
          </>
        );
      case 'portfolio':
        return (
          <>
            {heading}
            <PhotoItems
              items={arr<PhotoItem>(b.items)}
              fields={[
                { key: 'title', label: t('webMore.website.projectName') },
                { key: 'location', label: t('webMore.website.projectPlace') },
                { key: 'text', label: t('webMore.website.projectText'), long: true },
              ]}
              photos={imageOptions}
              multiple
              onChange={(items) => set({ items })}
              max={12}
              addLabel={t('webMore.website.addProject')}
              blank={{ title: '', location: '', text: '', materialIds: [] }}
            />
          </>
        );
      case 'story':
        return (
          <>
            {heading}
            <PhotoItems
              items={arr<PhotoItem>(b.items)}
              fields={[
                { key: 'label', label: t('webMore.website.stepLabel') },
                { key: 'title', label: t('webMore.website.fTitle') },
                { key: 'text', label: t('webMore.website.fShortDesc'), long: true },
              ]}
              photos={imageOptions}
              onChange={(items) => set({ items })}
              max={8}
              addLabel={t('webMore.website.addStep')}
              blank={{ label: '', title: '', text: '' }}
            />
          </>
        );
      default:
        return <Text size="sm">{t('webMore.website.unknownBlock')}</Text>;
    }
  };

  return (
    <Stack gap="sm">
      {blocks.map((b, i) => (
        <Card key={b.id} withBorder radius="md" p="sm">
          <Group justify="space-between" mb="xs">
            <Group gap="xs">
              <Badge variant="light">{blockLabel(b.type)}</Badge>
              {b.type in LAYOUT_OPTIONS && (
                <Select
                  size="xs"
                  w={170}
                  aria-label={t('webMore.website.layout')}
                  allowDeselect={false}
                  data={[
                    { value: 'auto', label: t('webMore.website.layout_auto') },
                    ...LAYOUT_OPTIONS[b.type as keyof SectionLayouts].map((v) => ({
                      value: v,
                      label: t(`webMore.website.layout_${v}` as AppKey),
                    })),
                  ]}
                  value={str(b.variant) || 'auto'}
                  onChange={(v) => update(i, { variant: v === 'auto' ? undefined : v })}
                />
              )}
            </Group>
            <Group gap={2}>
              <ActionIcon variant="subtle" color="gray" disabled={i === 0} onClick={() => move(i, -1)} aria-label={t('webMore.website.moveUp')}>
                <IconArrowUp size={14} />
              </ActionIcon>
              <ActionIcon variant="subtle" color="gray" disabled={i === blocks.length - 1} onClick={() => move(i, 1)} aria-label={t('webMore.website.moveDown')}>
                <IconArrowDown size={14} />
              </ActionIcon>
              <ActionIcon variant="subtle" color="red" onClick={() => onChange(blocks.filter((_, j) => j !== i))} aria-label={t('webMore.website.removeBlock')}>
                <IconTrash size={14} />
              </ActionIcon>
            </Group>
          </Group>
          <Stack gap="xs">{fields(b, i)}</Stack>
        </Card>
      ))}
      <Group gap="xs">
        <Menu withinPortal>
          <Menu.Target>
            <Button variant="light" leftSection={<IconPlus size={14} />} disabled={blocks.length >= 30}>
              {t('webMore.website.addSection')}
            </Button>
          </Menu.Target>
          <Menu.Dropdown>
            {Object.keys(BLOCK_LABELS).map((type) => (
              <Menu.Item key={type} onClick={() => onChange([...blocks, { id: newId(), type, ...NEW_BLOCK[type] }])}>
                {blockLabel(type)}
              </Menu.Item>
            ))}
          </Menu.Dropdown>
        </Menu>
        <Menu withinPortal>
          <Menu.Target>
            <Button variant="light" color="teal" leftSection={<IconPlus size={14} />} disabled={blocks.length >= 30}>
              {t('webSiteForms.cta.picker')}
            </Button>
          </Menu.Target>
          <Menu.Dropdown>
            {CTA_PRESETS.map((p) => (
              <Menu.Item key={p.key} onClick={() => onChange([...blocks, { id: newId(), ...p.block } as SiteBlock])}>
                {t(`webSiteForms.cta.preset.${p.key}` as AppKey)}
              </Menu.Item>
            ))}
            {formOptions.map((f) => (
              <Menu.Item key={f.value} onClick={() => onChange([...blocks, { id: newId(), type: 'form', formId: f.value, heading: f.label, text: '' }])}>
                {t('webSiteForms.cta.preset.form', { name: f.label })}
              </Menu.Item>
            ))}
          </Menu.Dropdown>
        </Menu>
        <Button variant="subtle" leftSection={<IconSparkles size={14} />} loading={pack.isPending} disabled={blocks.length >= 30} onClick={() => pack.mutate()}>
          {t('webMore.website.addIndustrySections')}
        </Button>
      </Group>
    </Stack>
  );
}
