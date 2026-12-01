'use client';

import { MultiSelect, TagsInput } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import api from '@/utils/api';
import { usePermissions } from '@/hooks/usePermissions';
import { useT } from '@/i18n/app';

export const TAG_CATALOG_QUERY_KEY = ['inbox-label-catalog'] as const;

/** The org tag list (same list the inbox and mobile app use). */
export function useTagCatalog() {
  return useQuery({
    queryKey: TAG_CATALOG_QUERY_KEY,
    queryFn: async () => {
      const raw = await api.get<unknown>('/inbox/labels/catalog');
      return Array.isArray(raw) ? raw.map(String).filter(Boolean) : [];
    },
    staleTime: 60_000,
  });
}

/**
 * Lead tag field. Owner / admin can type a new tag; everyone else picks from the
 * org tag list. Half-typed text is never saved as a tag on blur.
 */
export function TagPicker({
  value,
  onChange,
  label,
}: {
  value: string[];
  onChange: (tags: string[]) => void;
  label?: string;
}) {
  const { canCreateTags } = usePermissions();
  const { t } = useT();
  const fieldLabel = label ?? t('webSettings.tags.fieldLabel');
  const { data: catalog = [] } = useTagCatalog();
  const options = [...new Set([...catalog, ...value])];

  if (canCreateTags) {
    return (
      <TagsInput
        label={fieldLabel}
        placeholder={t('webSettings.tags.pickOrType')}
        data={options}
        value={value}
        onChange={onChange}
        acceptValueOnBlur={false}
        clearable
        splitChars={[',']}
      />
    );
  }
  return (
    <MultiSelect
      label={fieldLabel}
      placeholder={t('webSettings.tags.pick')}
      description={t('webSettings.tags.pickHelp')}
      data={options}
      value={value}
      onChange={onChange}
      searchable
      clearable
      nothingFoundMessage={t('webSettings.tags.noSuchTag')}
    />
  );
}
