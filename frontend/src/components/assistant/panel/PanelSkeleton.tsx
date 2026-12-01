'use client';

/** Loading state of the AI pane: the shapes of its cards (next step, draft, timeline). */
import { useT } from '@/i18n/app';
import { PanelCardsSkeleton } from '../skeletons';

export function PanelSkeleton() {
  const { t } = useT();
  return <PanelCardsSkeleton label={t('webAgent.status.working')} />;
}
