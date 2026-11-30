'use client';

import { ActionIcon, Button, Card, Group, NumberInput, Select, Stack, Switch, Text, TextInput, Textarea } from '@mantine/core';
import { IconArrowDown, IconArrowUp, IconPlus, IconTrash } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import type { PitchField } from '@/services/pitch.service';

type Rec = Record<string, unknown>;

/** "detailTitle" → "Detail title". */
const label = (key: string) => {
  const words = key.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** Cells of a table row are typed as "a | b | c", one row per line. */
const rowsToText = (v: unknown) =>
  Array.isArray(v) ? (v as unknown[]).map((r) => (Array.isArray(r) ? r.join(' | ') : '')).join('\n') : '';
const textToRows = (s: string) =>
  s.split('\n').filter((l) => l.trim()).map((l) => l.split('|').map((c) => c.trim()));

function move<T>(list: T[], i: number, by: number): T[] {
  const next = [...list];
  const [x] = next.splice(i, 1);
  next.splice(i + by, 0, x);
  return next;
}

function ItemTools({ i, count, onMove, onRemove }: { i: number; count: number; onMove: (by: number) => void; onRemove: () => void }) {
  const { t } = useT();
  return (
    <Group gap={2} wrap="nowrap">
      <ActionIcon size="sm" variant="subtle" disabled={i === 0} onClick={() => onMove(-1)} aria-label={t('webPitch.editor.moveUp')}><IconArrowUp size={14} /></ActionIcon>
      <ActionIcon size="sm" variant="subtle" disabled={i === count - 1} onClick={() => onMove(1)} aria-label={t('webPitch.editor.moveDown')}><IconArrowDown size={14} /></ActionIcon>
      <ActionIcon size="sm" variant="subtle" color="red" onClick={onRemove} aria-label={t('webPitch.form.removeItem')}><IconTrash size={14} /></ActionIcon>
    </Group>
  );
}

function FieldInput({ name, field, value, onChange }: { name: string; field: PitchField; value: unknown; onChange: (v: unknown) => void }) {
  const { t } = useT();
  const common = { label: label(name), description: field.hint };
  switch (field.k) {
    case 'str':
      return field.max > 160 ? (
        <Textarea {...common} value={typeof value === 'string' ? value : ''} maxLength={field.max} autosize minRows={2} maxRows={10}
          onChange={(e) => onChange(e.currentTarget.value || undefined)} />
      ) : (
        <TextInput {...common} value={typeof value === 'string' ? value : ''} maxLength={field.max}
          onChange={(e) => onChange(e.currentTarget.value || undefined)} />
      );
    case 'href':
      return <TextInput {...common} placeholder="#block-id or https://…" value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.currentTarget.value || undefined)} />;
    case 'num':
      return <NumberInput {...common} value={typeof value === 'number' ? value : ''} thousandSeparator=","
        onChange={(v) => onChange(typeof v === 'number' ? v : undefined)} />;
    case 'bool':
      return <Switch label={common.label} description={common.description} checked={value === true}
        onChange={(e) => onChange(e.currentTarget.checked || undefined)} />;
    case 'enum':
      return <Select {...common} data={field.values} value={typeof value === 'string' ? value : null} clearable
        onChange={(v) => onChange(v ?? undefined)} />;
    case 'rows':
      return <Textarea {...common} description={`${field.hint}. ${t('webPitch.form.rowsHint')}`} value={rowsToText(value)} autosize minRows={3} maxRows={14}
        styles={{ input: { fontFamily: 'var(--font-family-mono)', fontSize: 13 } }}
        onChange={(e) => { const r = textToRows(e.currentTarget.value); onChange(r.length ? r : undefined); }} />;
    case 'strs': {
      const list = Array.isArray(value) ? (value as string[]) : [];
      const set = (next: string[]) => onChange(next.length ? next : undefined);
      return (
        <Stack gap={6}>
          <div>
            <Text size="sm" fw={500}>{common.label}</Text>
            <Text size="xs" c="dimmed">{common.description}</Text>
          </div>
          {list.map((item, i) => (
            <Group key={i} gap="xs" align="flex-start" wrap="nowrap">
              <Textarea style={{ flex: 1 }} value={item} maxLength={field.max} autosize minRows={1} maxRows={8}
                aria-label={`${common.label} ${i + 1}`}
                onChange={(e) => set(list.map((x, j) => (j === i ? e.currentTarget.value : x)))} />
              <ItemTools i={i} count={list.length} onMove={(by) => set(move(list, i, by))} onRemove={() => set(list.filter((_, j) => j !== i))} />
            </Group>
          ))}
          {list.length < field.items && (
            <Button size="xs" variant="light" leftSection={<IconPlus size={14} />} onClick={() => set([...list, ''])} style={{ alignSelf: 'flex-start' }}>
              {t('webPitch.form.addItem')}
            </Button>
          )}
        </Stack>
      );
    }
    case 'list': {
      const list = Array.isArray(value) ? (value as Rec[]) : [];
      const set = (next: Rec[]) => onChange(next.length ? next : undefined);
      return (
        <Stack gap={6}>
          <div>
            <Text size="sm" fw={500}>{common.label}</Text>
            <Text size="xs" c="dimmed">{common.description}</Text>
          </div>
          {list.map((item, i) => (
            <Card key={i} withBorder padding="sm">
              <Group justify="space-between" mb={6}>
                <Text size="xs" fw={600} c="dimmed">{label(name)} {i + 1}</Text>
                <ItemTools i={i} count={list.length} onMove={(by) => set(move(list, i, by))} onRemove={() => set(list.filter((_, j) => j !== i))} />
              </Group>
              <PitchFieldsForm fields={field.fields} value={item} onChange={(v) => set(list.map((x, j) => (j === i ? v : x)))} />
            </Card>
          ))}
          {list.length < field.items && (
            <Button size="xs" variant="light" leftSection={<IconPlus size={14} />} onClick={() => set([...list, {}])} style={{ alignSelf: 'flex-start' }}>
              {t('webPitch.form.addItem')}
            </Button>
          )}
        </Stack>
      );
    }
  }
}

/** A form for an object from its field catalog (block fields, or the fields of one list item). */
export function PitchFieldsForm({ fields, value, onChange }: { fields: Record<string, PitchField>; value: Rec; onChange: (v: Rec) => void }) {
  return (
    <Stack gap="sm">
      {Object.entries(fields).map(([name, field]) => (
        <FieldInput
          key={name}
          name={name}
          field={field}
          value={value[name]}
          onChange={(v) => {
            const next = { ...value };
            if (v === undefined) delete next[name];
            else next[name] = v;
            onChange(next);
          }}
        />
      ))}
    </Stack>
  );
}
