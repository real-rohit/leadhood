'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Badge,
  Button,
  Combobox,
  Group,
  Loader,
  Pill,
  ScrollArea,
  Stack,
  Text,
  TextInput,
  useCombobox,
} from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { IconCheck, IconSearch } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { searchLeads, type LeadPick } from './leadPicks';

export const MAX_DIRECTIVE_LEADS = 200;

/**
 * Search leads (name / phone) and pick up to 200 for a directive. Picked leads show as
 * removable chips; `unknownCount` = leads already on the directive whose names we don't
 * have (shown as one count chip).
 */
export function DirectiveLeadPicker({
  value,
  onChange,
  unknownCount,
  onClearUnknown,
}: {
  value: LeadPick[];
  onChange: (next: LeadPick[]) => void;
  unknownCount: number;
  onClearUnknown: () => void;
}) {
  const { t } = useT();
  const combobox = useCombobox({ onDropdownClose: () => combobox.resetSelectedOption() });
  const [q, setQ] = useState('');
  const [search] = useDebouncedValue(q.trim(), 300);
  const total = value.length + unknownCount;
  const full = total >= MAX_DIRECTIVE_LEADS;

  const results = useQuery({
    queryKey: ['assistant', 'lead-search', search],
    queryFn: () => searchLeads(search, 20),
    enabled: combobox.dropdownOpened,
    staleTime: 60_000,
    placeholderData: (prev) => prev,
  });

  const picked = new Set(value.map((l) => l.id));

  const toggle = (id: string) => {
    if (picked.has(id)) {
      onChange(value.filter((l) => l.id !== id));
      return;
    }
    if (full) return;
    const lead = results.data?.find((l) => l.id === id);
    if (lead) onChange([...value, lead]);
  };

  const options = (results.data ?? []).map((l) => {
    const on = picked.has(l.id);
    return (
      <Combobox.Option key={l.id} value={l.id} active={on} disabled={!on && full}>
        <Group gap={8} wrap="nowrap" justify="space-between">
          <Group gap={8} wrap="nowrap" style={{ minWidth: 0 }}>
            {on ? <IconCheck size={14} color="var(--color-action-primary)" /> : null}
            <div style={{ minWidth: 0 }}>
              <Text size="sm" fw={on ? 600 : 500} truncate>
                {l.name}
              </Text>
              {l.phone ? (
                <Text size="xs" c="dimmed" truncate>
                  {l.phone}
                </Text>
              ) : null}
            </div>
          </Group>
          {l.stage ? (
            <Badge size="xs" variant="light" color="neutral" style={{ flexShrink: 0 }}>
              {l.stage}
            </Badge>
          ) : null}
        </Group>
      </Combobox.Option>
    );
  });

  return (
    <Stack gap={6}>
      <Group justify="space-between" gap={6}>
        <Text size="sm" fw={600}>
          {t('webAgent.composer.leadsLabel')}
        </Text>
        {total ? (
          <Group gap={6}>
            <Text size="xs" c="dimmed">
              {t('webAgent.composer.leadsPicked', { n: total })}
            </Text>
            <Button
              size="compact-xs"
              variant="subtle"
              color="neutral"
              onClick={() => {
                onChange([]);
                onClearUnknown();
              }}
            >
              {t('webAgent.composer.leadsClear')}
            </Button>
          </Group>
        ) : null}
      </Group>
      <Combobox
        store={combobox}
        onOptionSubmit={(id) => toggle(id)}
        withinPortal
        position="bottom-start"
      >
        <Combobox.Target>
          <TextInput
            leftSection={<IconSearch size={14} />}
            rightSection={results.isFetching ? <Loader size={14} /> : null}
            placeholder={t('webAgent.composer.leadsSearch')}
            value={q}
            onChange={(e) => {
              setQ(e.currentTarget.value);
              combobox.openDropdown();
              combobox.updateSelectedOptionIndex();
            }}
            onClick={() => combobox.openDropdown()}
            onFocus={() => combobox.openDropdown()}
            onBlur={() => combobox.closeDropdown()}
          />
        </Combobox.Target>
        <Combobox.Dropdown>
          <Combobox.Options>
            <ScrollArea.Autosize mah={260} type="scroll">
              {options.length ? (
                options
              ) : (
                <Combobox.Empty>
                  {results.isFetching
                    ? t('webAgent.composer.leadsSearching')
                    : t('webAgent.common.nothingFound')}
                </Combobox.Empty>
              )}
            </ScrollArea.Autosize>
          </Combobox.Options>
          {full ? (
            <Combobox.Footer>
              <Text size="xs" c="dimmed">
                {t('webAgent.composer.leadsMax', { n: MAX_DIRECTIVE_LEADS })}
              </Text>
            </Combobox.Footer>
          ) : null}
        </Combobox.Dropdown>
      </Combobox>
      {total ? (
        <ScrollArea.Autosize mah={132} type="auto">
          <Pill.Group gap={6}>
            {unknownCount ? (
              <Pill withRemoveButton onRemove={onClearUnknown}>
                {t('webAgent.composer.leadsEarlier', { n: unknownCount })}
              </Pill>
            ) : null}
            {value.map((l) => (
              <Pill
                key={l.id}
                withRemoveButton
                onRemove={() => onChange(value.filter((x) => x.id !== l.id))}
                removeButtonProps={{ 'aria-label': t('webAgent.composer.removeLead', { name: l.name }) }}
              >
                {l.name}
              </Pill>
            ))}
          </Pill.Group>
        </ScrollArea.Autosize>
      ) : (
        <Text size="xs" c="dimmed">
          {t('webAgent.composer.leadsHelp')}
        </Text>
      )}
    </Stack>
  );
}
