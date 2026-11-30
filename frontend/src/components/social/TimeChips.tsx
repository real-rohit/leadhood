'use client';

import { useState } from 'react';
import { Badge, Button, CloseButton, Group, Text } from '@mantine/core';
import { TimePicker } from '@mantine/dates';
import '@mantine/dates/styles.css';
import { IconPlus } from '@tabler/icons-react';
import { useT } from '@/i18n/app';

/** "19:27" → "7:27 PM" (stored as 24-hour "HH:mm"; people read 12-hour). */
export function to12h(hm: string): string {
  const [h, m] = hm.split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return hm;
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

/** Times as 12-hour chips with a 12-hour picker to add one; the value stays "HH:mm", sorted. */
export function TimeChips({
  label,
  description,
  value,
  onChange,
  disabled,
}: {
  label: string;
  description?: string;
  value: string[];
  onChange: (times: string[]) => void;
  disabled?: boolean;
}) {
  const { t } = useT();
  const [draft, setDraft] = useState('');
  const add = () => {
    const hm = draft.slice(0, 5);
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(hm) || value.includes(hm)) return;
    onChange([...value, hm].sort());
    setDraft('');
  };
  return (
    <div>
      <Text size="sm" fw={500}>{label}</Text>
      {description && <Text size="xs" c="dimmed">{description}</Text>}
      <Group gap={6} mt={6}>
        {value.map((time) => (
          <Badge
            key={time}
            variant="light"
            size="lg"
            rightSection={
              !disabled && (
                <CloseButton size="xs" aria-label={t('app.delete')} onClick={() => onChange(value.filter((x) => x !== time))} />
              )
            }
          >
            {to12h(time)}
          </Badge>
        ))}
        {!disabled && (
          <>
            <TimePicker size="xs" w={130} format="12h" withDropdown value={draft} onChange={setDraft} aria-label={label} />
            <Button size="xs" variant="light" leftSection={<IconPlus size={14} />} onClick={add} disabled={!draft}>
              {t('webMore.status.addTime')}
            </Button>
          </>
        )}
      </Group>
    </div>
  );
}
