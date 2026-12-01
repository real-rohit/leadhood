'use client';

/**
 * Final check before posting: the skill's QA checklist as ticks and crosses (AI checks the
 * render), and "Fix all" that plans the fix ops in the "Apply comments" dialog.
 */
import React, { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Alert, Badge, Button, Card, Group, Stack, Text, ThemeIcon } from '@mantine/core';
import { IconCheck, IconChecklist, IconQuestionMark, IconTool, IconX } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import type { StudioQaResult, StudioReviewApi, StudioVersion } from '@/services/video-studio-review.service';
import { ApplyCommentsDialog } from './ApplyCommentsDialog';
import { errorText, type OpTimelineView } from './review.utils';
import { reviewKeys, subscribeStudioSocket, type StudioProjectSubscribe } from './useStudioReview';

export function StudioQaCard({
  api,
  projectId,
  timeline,
  subscribe = subscribeStudioSocket,
  onFixed,
  initial,
}: {
  api: StudioReviewApi;
  projectId: string;
  timeline?: OpTimelineView | null;
  subscribe?: StudioProjectSubscribe;
  /** A fix made a new version (reload the project). */
  onFixed?: (v: StudioVersion | null) => void;
  /** Result to show at once (demo / cached). */
  initial?: StudioQaResult | null;
}) {
  const { t } = useT();
  const qc = useQueryClient();
  const [result, setResult] = useState<StudioQaResult | null>(initial ?? null);
  const [fixing, setFixing] = useState(false);
  const run = useMutation({
    mutationFn: () => api.runQa(projectId),
    onSuccess: setResult,
  });

  const items = result?.items ?? [];
  const pass = items.filter((i) => i.pass === true).length;
  const failed = items.filter((i) => i.pass === false).length;
  const fixOps = result?.fixOps ?? [];

  return (
    <Card withBorder radius="md" p="md" data-testid="studio-qa-card">
      <Stack gap="sm">
        <Group justify="space-between" wrap="wrap" gap="xs">
          <Group gap="xs">
            <IconChecklist size={20} />
            <div>
              <Text fw={700}>{t('webStudioReview.qa.title')}</Text>
              <Text size="xs" c="dimmed">
                {t('webStudioReview.qa.help')}
              </Text>
            </div>
          </Group>
          <Group gap="xs">
            {result && items.length > 0 && (
              <Badge variant="light" color={failed === 0 ? 'success' : 'warning'}>
                {t('webStudioReview.qa.score', { pass, total: items.length })}
              </Badge>
            )}
            <Button
              size="xs"
              variant={result ? 'default' : 'light'}
              loading={run.isPending}
              onClick={() => run.mutate()}
            >
              {result ? t('webStudioReview.qa.rerun') : t('webStudioReview.qa.run')}
            </Button>
          </Group>
        </Group>

        {run.isError && (
          <Alert color="danger" variant="light">
            {t('webStudioReview.qa.failed', { error: errorText(run.error) })}
          </Alert>
        )}
        {run.isPending && !result && (
          <Text size="sm" c="dimmed">
            {t('webStudioReview.qa.running')}
          </Text>
        )}
        {result && items.length === 0 && (
          <Text size="sm" c="dimmed">
            {t('webStudioReview.qa.none')}
          </Text>
        )}

        {items.length > 0 && (
          <Stack gap={6} component="ul" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {items.map((it, i) => (
              <Group key={i} gap="sm" wrap="nowrap" align="flex-start" component="li">
                <ThemeIcon
                  size={22}
                  radius="xl"
                  variant="light"
                  color={it.pass === true ? 'success' : it.pass === false ? 'danger' : 'gray'}
                  aria-label={
                    it.pass === true
                      ? t('webStudioReview.qa.pass')
                      : it.pass === false
                        ? t('webStudioReview.qa.fail')
                        : t('webStudioReview.qa.unchecked')
                  }
                >
                  {it.pass === true ? <IconCheck size={14} /> : it.pass === false ? <IconX size={14} /> : <IconQuestionMark size={14} />}
                </ThemeIcon>
                <div style={{ minWidth: 0 }}>
                  <Text size="sm" fw={it.pass === false ? 600 : 400}>
                    {it.item}
                  </Text>
                  {it.note && (
                    <Text size="xs" c="dimmed">
                      {it.note}
                    </Text>
                  )}
                </div>
              </Group>
            ))}
          </Stack>
        )}

        {result && items.length > 0 && failed === 0 && pass === items.length && (
          <Text size="sm" c="success">
            {t('webStudioReview.qa.allGood')}
          </Text>
        )}
        {fixOps.length > 0 && (
          <Group justify="flex-end">
            <Button leftSection={<IconTool size={16} />} onClick={() => setFixing(true)}>
              {t('webStudioReview.qa.fixAll', { n: fixOps.length })}
            </Button>
          </Group>
        )}
      </Stack>

      <ApplyCommentsDialog
        opened={fixing}
        onClose={() => setFixing(false)}
        api={api}
        projectId={projectId}
        threads={[]}
        presetOps={fixOps}
        timeline={timeline}
        subscribe={subscribe}
        onLanded={(v) => {
          void qc.invalidateQueries({ queryKey: reviewKeys.versions(projectId) });
          setResult(null);
          onFixed?.(v);
        }}
      />
    </Card>
  );
}
