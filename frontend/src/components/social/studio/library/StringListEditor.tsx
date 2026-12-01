'use client';

import { ActionIcon, Button, Group, Stack, Text, Textarea } from '@mantine/core';
import { IconPlus, IconTrash } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { STUDIO_SKILL_LIMITS } from '@/services/video-studio-library.service';

/** A short list of one-line texts (output steps, brand rules, QA items): edit, remove, add. */
export function StringListEditor({
  label,
  help,
  items,
  onChange,
  placeholder,
  numbered,
  disabled,
  hideLabel,
}: {
  label: string;
  help?: string;
  items: string[];
  onChange: (items: string[]) => void;
  placeholder?: string;
  numbered?: boolean;
  disabled?: boolean;
  /** The section already shows the label (e.g. an accordion title): show only the help. */
  hideLabel?: boolean;
}) {
  const { t } = useT();
  const full = items.length >= STUDIO_SKILL_LIMITS.listItems;
  return (
    <Stack gap={6}>
      <div>
        {!hideLabel && <Text size="sm" fw={600}>{label}</Text>}
        {help && <Text size="xs" c="dimmed">{help}</Text>}
      </div>
      {items.map((item, i) => (
        <Group key={i} gap={6} wrap="nowrap" align="flex-start">
          {numbered && (
            <Text size="sm" c="dimmed" w={22} ta="right" pt={6}>{i + 1}.</Text>
          )}
          <Textarea
            aria-label={`${label} ${i + 1}`}
            value={item}
            autosize
            minRows={1}
            maxRows={4}
            maxLength={STUDIO_SKILL_LIMITS.listItemChars}
            placeholder={placeholder}
            disabled={disabled}
            onChange={(e) => onChange(items.map((x, j) => (j === i ? e.currentTarget.value : x)))}
            style={{ flex: 1 }}
          />
          <ActionIcon
            variant="subtle"
            color="neutral"
            mt={4}
            aria-label={t('webStudioSkills.list.remove', { n: i + 1 })}
            disabled={disabled}
            onClick={() => onChange(items.filter((_, j) => j !== i))}
          >
            <IconTrash size={16} />
          </ActionIcon>
        </Group>
      ))}
      {!items.length && <Text size="xs" c="dimmed">{t('webStudioSkills.list.empty')}</Text>}
      <Group>
        <Button
          variant="subtle"
          size="compact-sm"
          leftSection={<IconPlus size={14} />}
          disabled={disabled || full}
          onClick={() => onChange([...items, ''])}
        >
          {t('webStudioSkills.list.add')}
        </Button>
      </Group>
    </Stack>
  );
}
