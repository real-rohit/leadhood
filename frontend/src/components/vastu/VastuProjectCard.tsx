'use client';

import { ActionIcon, Menu, Skeleton } from '@mantine/core';
import { IconCompass, IconCopy, IconDots, IconNavigation, IconTrash } from '@tabler/icons-react';
import Link from 'next/link';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import type { VastuProjectListItem } from '@/services/vastu.service';
import { useResolvedMediaUrl } from '@/hooks/useResolvedMediaUrl';
import { useT } from '@/i18n/app';
import './vastu-screens.css';

dayjs.extend(relativeTime);

// Same bands as lib/vastu scoreBand; inlined so the list page does not load the vastu engine.
const band = (n: number) => (n >= 75 ? 'good' : n >= 50 ? 'ok' : 'bad');

type Props = {
  project: VastuProjectListItem;
  onDuplicate: () => void;
  onDelete: () => void;
};

/** A project in the list: plan thumbnail with its score, name, facing and when it was last changed. */
export function VastuProjectCard({ project, onDuplicate, onDelete }: Props) {
  const { t } = useT();
  const thumb = useResolvedMediaUrl(null, project.thumbnailKey, null, {
    enabled: !!project.thumbnailKey,
    previewWidth: 480,
  });
  const s = project.summary || {};
  const score = typeof s.score === 'number' ? Math.round(s.score) : null;
  const issues = typeof s.issues === 'number' ? s.issues : 0;

  return (
    <article className="vs-list-card">
      <Link href={`/dashboard/vastu/${project.id}`} className="vs-list-link">
        <div className="vs-list-thumb">
          {thumb.url ? (
            <img src={thumb.url} alt="" loading="lazy" />
          ) : (
            <div className="vs-list-thumb-empty"><IconCompass size={36} stroke={1.2} /></div>
          )}
          {score !== null && (
            <span className={`vs-pill vs-list-score vs-is-${band(score)}`} aria-label={t('webVastu.list.score', { n: score })}>
              <b>{score}</b>/100
            </span>
          )}
        </div>
        <div className="vs-list-body">
          <span className="vs-list-name">{project.name}</span>
          {typeof s.facing === 'number' ? (
            <span className="vs-list-facing">
              <IconNavigation size={14} style={{ transform: `rotate(${s.facing}deg)`, flex: '0 0 auto' }} aria-hidden />
              {t('webVastu.list.facing', { deg: s.facing.toFixed(1), zone: s.zone || '' })}
            </span>
          ) : (
            <span className="vs-list-facing">{t('webVastu.list.noFacing')}</span>
          )}
          <div className="vs-list-foot">
            <span>{t('webVastu.list.updated', { when: dayjs(project.updatedAt).fromNow() })}</span>
            <span className="vs-list-tags">
              {issues > 0 && <span className="vs-pill vs-sev-major">{t('webVastu.list.issues', { n: issues })}</span>}
              {project.status === 'final' && <span className="vs-pill vs-is-good">{t('webVastu.list.final')}</span>}
              <span className="vs-pill vs-is-none">{project.flow === 'build' ? t('webVastu.list.flowBuild') : t('webVastu.list.flowHave')}</span>
            </span>
          </div>
        </div>
      </Link>
      <Menu position="bottom-end" withinPortal>
        <Menu.Target>
          <ActionIcon variant="default" className="vs-list-menu" aria-label={t('webVastu.list.more', { name: project.name })}>
            <IconDots size={16} />
          </ActionIcon>
        </Menu.Target>
        <Menu.Dropdown>
          <Menu.Item leftSection={<IconCopy size={14} />} onClick={onDuplicate}>{t('webVastu.list.duplicate')}</Menu.Item>
          <Menu.Item leftSection={<IconTrash size={14} />} color="red" onClick={onDelete}>{t('webVastu.list.delete')}</Menu.Item>
        </Menu.Dropdown>
      </Menu>
    </article>
  );
}

/** Placeholder with the card's shape while the list loads. */
export function VastuProjectCardSkeleton() {
  return (
    <div className="vs-list-card" aria-hidden>
      <div className="vs-list-link">
        <Skeleton className="vs-list-thumb" radius={0} />
        <div className="vs-list-body">
          <Skeleton h={16} w="70%" />
          <Skeleton h={12} w="50%" mt={6} />
          <Skeleton h={12} w="40%" mt={10} />
        </div>
      </div>
    </div>
  );
}
