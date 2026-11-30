'use client';

import React from 'react';
import { Badge, List, Text } from '@mantine/core';
import { useT } from '@/i18n/app';
import type { LocalIssue, LocalPage } from '@/services/local-pages.service';

/** "In Google" / "Not in Google yet" for a local page (G9.5). */
export function GoogleBadge({ page }: { page: Pick<LocalPage, 'indexable'> }) {
  const { t } = useT();
  return (
    <Badge size="sm" variant="light" color={page.indexable ? 'teal' : 'orange'}>
      {page.indexable ? t('webLocal.inGoogle') : t('webLocal.notInGoogle')}
    </Badge>
  );
}

/** What keeps a local page out of Google, in plain words. */
export function LocalIssues({ issues }: { issues: LocalIssue[] }) {
  const { t } = useT();
  if (!issues.length) return null;
  return (
    <List size="sm" spacing={4}>
      {issues.map((i, n) => (
        <List.Item key={n}>
          <Text size="sm">
            {i.kind === 'few_words'
              ? t('webLocal.issueWords', { words: i.words, need: i.need })
              : i.kind === 'no_local_proof'
                ? t('webLocal.issueProof')
                : t('webLocal.issueCopy', { title: i.title })}
          </Text>
        </List.Item>
      ))}
    </List>
  );
}
