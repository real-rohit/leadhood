'use client';

import { Select } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { OpsFormsService } from '@/services/operations.service';
import { useTe } from '@/i18n/task-engine';

/**
 * "Done needs a form": any task, delegation or checklist can carry an Ops Form.
 * The doer then gets the same form screen as a chain step; filling it is the Done.
 */
export function TaskFormPicker({
  value,
  onChange,
  size,
}: {
  value: string | null;
  onChange: (formId: string | null) => void;
  size?: 'xs' | 'sm' | 'md';
}) {
  const { t } = useTe();
  const { data: forms } = useQuery({
    queryKey: ['ops-forms', 'task-form-picker'],
    queryFn: () => OpsFormsService.listForms(),
    staleTime: 60_000,
  });
  const data = (forms ?? [])
    .filter((f) => f.status === 'published' || f.id === value)
    .map((f) => ({ value: f.id, label: f.name }));
  return (
    <Select
      size={size}
      label={t('assign.doneForm')}
      description={t('assign.doneFormHint')}
      placeholder={t('assign.noForm')}
      data={data}
      value={value}
      onChange={onChange}
      searchable
      clearable
    />
  );
}
