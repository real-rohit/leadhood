'use client';

import { Badge } from '@mantine/core';
import { useT } from '@/i18n/app';
import type { SaveStatus } from './useVastuProject';

/** Autosave state: Saved / Saving… / Offline — retrying. */
export function SaveBadge({ status }: { status: SaveStatus }) {
  const { t } = useT();
  if (status === 'offline') return <Badge color="orange" variant="light">{t('webVastu.save.offline')}</Badge>;
  if (status === 'saving' || status === 'pending') return <Badge color="gray" variant="light">{t('webVastu.save.saving')}</Badge>;
  if (status === 'conflict') return <Badge color="red" variant="light">{t('webVastu.save.conflictTitle')}</Badge>;
  return <Badge color="teal" variant="light">{t('webVastu.save.saved')}</Badge>;
}
