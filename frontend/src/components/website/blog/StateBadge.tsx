'use client';

import { Badge } from '@mantine/core';
import dayjs from 'dayjs';
import { useT } from '@/i18n/app';
import type { BlogPost } from '@/services/blog.service';

/** Draft, scheduled (with its time) or published (G9.1). */
export function StateBadge({ post }: { post: Pick<BlogPost, 'state' | 'publishedAt'> }) {
  const { t } = useT();
  if (post.state === 'published') {
    return (
      <Badge color="success" variant="light">
        {t('webBlog.statePublished')}
      </Badge>
    );
  }
  if (post.state === 'scheduled') {
    return (
      <Badge color="info" variant="light">
        {t('webBlog.stateScheduled', { when: dayjs(post.publishedAt).format('D MMM, HH:mm') })}
      </Badge>
    );
  }
  return (
    <Badge color="neutral" variant="light">
      {t('webBlog.stateDraft')}
    </Badge>
  );
}
