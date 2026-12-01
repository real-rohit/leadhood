'use client';

import { ActionIcon, Button, Card, ColorInput, Group, Menu, NumberInput, SegmentedControl, Select, Stack, Text, TextInput, Textarea } from '@mantine/core';
import { IconArrowDown, IconArrowUp, IconCopy, IconPlus, IconTrash } from '@tabler/icons-react';
import { useT, type AppKey } from '@/i18n/app';
import type { EmailBlock } from './types';

const BLOCK_KEYS: Record<string, AppKey> = {
  hero: 'webEmailMarketing.block.hero',
  heading: 'webEmailMarketing.block.heading',
  text: 'webEmailMarketing.block.text',
  image: 'webEmailMarketing.block.image',
  button: 'webEmailMarketing.block.button',
  features: 'webEmailMarketing.block.features',
  products: 'webEmailMarketing.block.products',
  divider: 'webEmailMarketing.block.divider',
  spacer: 'webEmailMarketing.block.spacer',
};

const NEW_BLOCK: Record<string, () => EmailBlock> = {
  hero: () => ({ type: 'hero', heading: '', subheading: '', imageUrl: '', cta: { label: '', href: '' } }),
  heading: () => ({ type: 'heading', text: '', level: 1, align: 'left' }),
  text: () => ({ type: 'text', body: '', align: 'left' }),
  image: () => ({ type: 'image', imageUrl: '', alt: '', href: '' }),
  button: () => ({ type: 'button', label: '', href: '', align: 'center' }),
  features: () => ({ type: 'features', heading: '', items: [{ title: '', text: '' }] }),
  products: () => ({ type: 'products', heading: '', productIds: [], showPrices: true }),
  divider: () => ({ type: 'divider' }),
  spacer: () => ({ type: 'spacer', size: 24 }),
};

let seq = 0;
const withId = (b: EmailBlock): EmailBlock => ({ ...b, id: b.id || `new-${Date.now().toString(36)}-${(seq++).toString(36)}` });

type ProductOption = { value: string; label: string };

/** Ordered list of email blocks with add / move / copy / delete and the fields of each type. */
export function BlockEditor({
  blocks,
  onChange,
  mergeFields,
  products = [],
  readOnly = false,
}: {
  blocks: EmailBlock[];
  onChange: (blocks: EmailBlock[]) => void;
  mergeFields: string[];
  products?: ProductOption[];
  readOnly?: boolean;
}) {
  const { t } = useT();
  const list = blocks.map(withId);
  const set = (i: number, patch: Record<string, unknown>) => onChange(list.map((b, j) => (j === i ? { ...b, ...patch } : b)));
  const move = (i: number, d: -1 | 1) => {
    const next = [...list];
    const [b] = next.splice(i, 1);
    next.splice(i + d, 0, b);
    onChange(next);
  };
  const add = (type: string, at = list.length) => {
    const next = [...list];
    next.splice(at, 0, withId(NEW_BLOCK[type]()));
    onChange(next);
  };
  const insertField = (i: number, key: string, field: string) => {
    const b = list[i];
    set(i, { [key]: `${String(b[key] || '')}{{${field}}}` });
  };

  const fieldMenu = (i: number, key: string) =>
    readOnly ? null : (
      <Menu withinPortal position="bottom-end">
        <Menu.Target>
          <Button size="compact-xs" variant="subtle">{t('webEmailMarketing.editor.insertField')}</Button>
        </Menu.Target>
        <Menu.Dropdown>
          {mergeFields.filter((f) => f !== 'unsubscribe_url').map((f) => (
            <Menu.Item key={f} onClick={() => insertField(i, key, f)}>{`{{${f}}}`}</Menu.Item>
          ))}
        </Menu.Dropdown>
      </Menu>
    );

  const addMenu = (at?: number) =>
    readOnly ? null : (
      <Menu withinPortal>
        <Menu.Target>
          <Button size="xs" variant="light" leftSection={<IconPlus size={14} />}>{t('webEmailMarketing.editor.addBlock')}</Button>
        </Menu.Target>
        <Menu.Dropdown>
          {Object.keys(NEW_BLOCK).map((type) => (
            <Menu.Item key={type} onClick={() => add(type, at)}>{t(BLOCK_KEYS[type])}</Menu.Item>
          ))}
        </Menu.Dropdown>
      </Menu>
    );

  const alignControl = (i: number, b: EmailBlock) => (
    <SegmentedControl
      size="xs"
      disabled={readOnly}
      value={String(b.align || 'left')}
      onChange={(v) => set(i, { align: v })}
      data={[
        { value: 'left', label: t('webEmailMarketing.editor.alignLeft') },
        { value: 'center', label: t('webEmailMarketing.editor.alignCenter') },
        { value: 'right', label: t('webEmailMarketing.editor.alignRight') },
      ]}
    />
  );

  const fields = (b: EmailBlock, i: number) => {
    switch (b.type) {
      case 'hero':
        return (
          <Stack gap="xs">
            <TextInput label={t('webEmailMarketing.editor.headline')} value={b.heading || ''} readOnly={readOnly} onChange={(e) => set(i, { heading: e.currentTarget.value })} rightSection={fieldMenu(i, 'heading')} rightSectionWidth={110} />
            <Textarea label={t('webEmailMarketing.editor.subheading')} autosize minRows={2} value={b.subheading || ''} readOnly={readOnly} onChange={(e) => set(i, { subheading: e.currentTarget.value })} />
            <TextInput label={t('webEmailMarketing.editor.imageUrl')} placeholder="https://" value={b.imageUrl || ''} readOnly={readOnly} onChange={(e) => set(i, { imageUrl: e.currentTarget.value })} />
            <Group grow>
              <TextInput label={t('webEmailMarketing.editor.buttonLabel')} value={b.cta?.label || ''} readOnly={readOnly} onChange={(e) => set(i, { cta: { ...(b.cta || {}), label: e.currentTarget.value } })} />
              <TextInput label={t('webEmailMarketing.editor.buttonLink')} placeholder="https://" value={b.cta?.href || ''} readOnly={readOnly} onChange={(e) => set(i, { cta: { ...(b.cta || {}), href: e.currentTarget.value } })} />
            </Group>
          </Stack>
        );
      case 'heading':
        return (
          <Stack gap="xs">
            <TextInput value={b.text || ''} placeholder={t('webEmailMarketing.editor.headingPlaceholder')} readOnly={readOnly} onChange={(e) => set(i, { text: e.currentTarget.value })} rightSection={fieldMenu(i, 'text')} rightSectionWidth={110} />
            <Group>
              <SegmentedControl size="xs" disabled={readOnly} value={String(b.level || 1)} onChange={(v) => set(i, { level: Number(v) })} data={[{ value: '1', label: t('webEmailMarketing.editor.large') }, { value: '2', label: t('webEmailMarketing.editor.small') }]} />
              {alignControl(i, b)}
            </Group>
          </Stack>
        );
      case 'text':
        return (
          <Stack gap="xs">
            <Textarea autosize minRows={3} value={b.body || ''} placeholder={t('webEmailMarketing.editor.textPlaceholder')} readOnly={readOnly} onChange={(e) => set(i, { body: e.currentTarget.value })} />
            <Group justify="space-between">
              <Text size="xs" c="dimmed">{t('webEmailMarketing.editor.textHelp')}</Text>
              <Group gap="xs">{alignControl(i, b)}{fieldMenu(i, 'body')}</Group>
            </Group>
          </Stack>
        );
      case 'image':
        return (
          <Stack gap="xs">
            <TextInput label={t('webEmailMarketing.editor.imageUrl')} placeholder="https://" value={b.imageUrl || ''} readOnly={readOnly} onChange={(e) => set(i, { imageUrl: e.currentTarget.value })} />
            <Group grow>
              <TextInput label={t('webEmailMarketing.editor.altText')} value={b.alt || ''} readOnly={readOnly} onChange={(e) => set(i, { alt: e.currentTarget.value })} />
              <TextInput label={t('webEmailMarketing.editor.imageLink')} placeholder="https://" value={b.href || ''} readOnly={readOnly} onChange={(e) => set(i, { href: e.currentTarget.value })} />
            </Group>
          </Stack>
        );
      case 'button':
        return (
          <Stack gap="xs">
            <Group grow>
              <TextInput label={t('webEmailMarketing.editor.buttonLabel')} value={b.label || ''} readOnly={readOnly} onChange={(e) => set(i, { label: e.currentTarget.value })} />
              <TextInput label={t('webEmailMarketing.editor.buttonLink')} placeholder="https://" value={b.href || ''} readOnly={readOnly} onChange={(e) => set(i, { href: e.currentTarget.value })} />
            </Group>
            <Group>
              <ColorInput size="xs" w={140} disabled={readOnly} placeholder={t('webEmailMarketing.editor.color')} value={b.color || ''} onChange={(v) => set(i, { color: v || undefined })} />
              {alignControl(i, b)}
            </Group>
          </Stack>
        );
      case 'features':
        return (
          <Stack gap="xs">
            <TextInput label={t('webEmailMarketing.editor.sectionHeading')} value={b.heading || ''} readOnly={readOnly} onChange={(e) => set(i, { heading: e.currentTarget.value })} />
            {(b.items || []).map((item: { title: string; text: string }, k: number) => (
              <Group key={k} align="flex-end" wrap="nowrap">
                <TextInput style={{ flex: 1 }} placeholder={t('webEmailMarketing.editor.pointTitle')} value={item.title} readOnly={readOnly} onChange={(e) => set(i, { items: b.items.map((x: any, j: number) => (j === k ? { ...x, title: e.currentTarget.value } : x)) })} />
                <TextInput style={{ flex: 2 }} placeholder={t('webEmailMarketing.editor.pointText')} value={item.text} readOnly={readOnly} onChange={(e) => set(i, { items: b.items.map((x: any, j: number) => (j === k ? { ...x, text: e.currentTarget.value } : x)) })} />
                {!readOnly && (
                  <ActionIcon variant="subtle" color="danger" aria-label={t('app.delete')} onClick={() => set(i, { items: b.items.filter((_: unknown, j: number) => j !== k) })}>
                    <IconTrash size={14} />
                  </ActionIcon>
                )}
              </Group>
            ))}
            {!readOnly && (b.items || []).length < 6 && (
              <Button size="compact-xs" variant="subtle" onClick={() => set(i, { items: [...(b.items || []), { title: '', text: '' }] })}>{t('webEmailMarketing.editor.addPoint')}</Button>
            )}
          </Stack>
        );
      case 'products':
        return (
          <Stack gap="xs">
            <TextInput label={t('webEmailMarketing.editor.sectionHeading')} value={b.heading || ''} readOnly={readOnly} onChange={(e) => set(i, { heading: e.currentTarget.value })} />
            <Select
              searchable
              disabled={readOnly}
              label={t('webEmailMarketing.editor.addProduct')}
              placeholder={products.length ? t('webEmailMarketing.editor.pickProduct') : t('webEmailMarketing.editor.noProducts')}
              data={products.filter((p) => !(b.productIds || []).includes(p.value))}
              value={null}
              onChange={(v) => v && set(i, { productIds: [...(b.productIds || []), v].slice(0, 6) })}
            />
            <Group gap="xs">
              {(b.productIds || []).map((id: string) => (
                <Button key={id} size="compact-xs" variant="default" rightSection={readOnly ? null : <IconTrash size={12} />} onClick={() => !readOnly && set(i, { productIds: b.productIds.filter((x: string) => x !== id) })}>
                  {products.find((p) => p.value === id)?.label || id.slice(0, 8)}
                </Button>
              ))}
            </Group>
          </Stack>
        );
      case 'spacer':
        return <NumberInput w={160} label={t('webEmailMarketing.editor.height')} min={8} max={80} value={Number(b.size) || 24} readOnly={readOnly} onChange={(v) => set(i, { size: Number(v) || 24 })} />;
      default:
        return null;
    }
  };

  return (
    <Stack gap="sm">
      {!list.length && (
        <Card withBorder padding="lg" radius="md" ta="center">
          <Text size="sm" c="dimmed" mb="sm">{t('webEmailMarketing.editor.empty')}</Text>
          <Group justify="center">{addMenu()}</Group>
        </Card>
      )}
      {list.map((b, i) => (
        <Card key={b.id} withBorder padding="sm" radius="md">
          <Group justify="space-between" mb={b.type === 'divider' ? 0 : 'xs'}>
            <Text size="xs" fw={600} c="dimmed" tt="uppercase">{BLOCK_KEYS[b.type] ? t(BLOCK_KEYS[b.type]) : b.type}</Text>
            {!readOnly && (
              <Group gap={4}>
                <ActionIcon size="sm" variant="subtle" disabled={i === 0} aria-label={t('webEmailMarketing.editor.moveUp')} onClick={() => move(i, -1)}><IconArrowUp size={14} /></ActionIcon>
                <ActionIcon size="sm" variant="subtle" disabled={i === list.length - 1} aria-label={t('webEmailMarketing.editor.moveDown')} onClick={() => move(i, 1)}><IconArrowDown size={14} /></ActionIcon>
                <ActionIcon size="sm" variant="subtle" aria-label={t('webEmailMarketing.editor.copyBlock')} onClick={() => onChange([...list.slice(0, i + 1), withId({ ...b, id: undefined }), ...list.slice(i + 1)])}><IconCopy size={14} /></ActionIcon>
                <ActionIcon size="sm" variant="subtle" color="danger" aria-label={t('app.delete')} onClick={() => onChange(list.filter((_, j) => j !== i))}><IconTrash size={14} /></ActionIcon>
              </Group>
            )}
          </Group>
          {fields(b, i)}
        </Card>
      ))}
      {list.length > 0 && <Group>{addMenu()}</Group>}
    </Stack>
  );
}
