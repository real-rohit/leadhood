'use client';

import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Anchor, Badge, Button, Card, Checkbox, Code, Group, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconArrowBackUp, IconCheck, IconRefresh } from '@tabler/icons-react';
import dayjs from 'dayjs';
import { APP_MESSAGES, useT, type AppKey } from '@/i18n/app';
import { usePermissions } from '@/hooks/usePermissions';
import { Permission } from '@/utils/permissions';
import { WebsiteCheckService, canFixPages, platformName, type WebsiteChange, type WebsiteCheck } from '@/services/website-check.service';
import { ConnectForm, Connected } from './WebsiteConnection';

type T = ReturnType<typeof useT>['t'];

/** What a Yoast site adds (e.g. with the Code Snippets plugin) so other apps may set its titles. */
const YOAST_SNIPPET = `add_action('init', function () {
  foreach (['post', 'page', 'product'] as $type) {
    foreach (['_yoast_wpseo_title', '_yoast_wpseo_metadesc'] as $key) {
      register_post_meta($type, $key, [
        'type' => 'string', 'single' => true, 'show_in_rest' => true,
        'sanitize_callback' => 'sanitize_text_field',
        'auth_callback' => function () { return current_user_can('edit_posts'); },
      ]);
    }
  }
});`;

const shortUrl = (url: string) => {
  const path = url.replace(/^https?:\/\/[^/]+/, '') || '/';
  return path.length > 60 ? `…${path.slice(-58)}` : path;
};

function fieldLabel(t: T, field: WebsiteChange['field']) {
  return t(field === 'title' ? 'webCheck.fixNewTitle' : field === 'description' ? 'webCheck.fixNewDescription' : 'webCheck.applyFieldAlt');
}

function reasonText(t: T, reason: string | null) {
  const key = `webCheck.reason_${reason}`;
  return key in APP_MESSAGES ? t(key as AppKey) : reason;
}

/**
 * G7.3: connect the business's WordPress or Shopify site, see each change before and after,
 * approve, and undo. Only the owner or an admin connects, applies and undoes.
 */
export function WebsiteApplyChanges({ check }: { check: WebsiteCheck }) {
  const { t } = useT();
  const { hasPermission } = usePermissions();
  const canApprove = hasPermission(Permission.MANAGE_SETTINGS);
  const queryClient = useQueryClient();
  const [reconnect, setReconnect] = useState(false);

  const { data: connection, isLoading } = useQuery({
    queryKey: ['website-connection'],
    queryFn: () => WebsiteCheckService.connection(),
  });
  const showForm = canApprove && (!connection || reconnect);

  return (
    <Card withBorder radius="md" p="md">
      <Text fw={600}>{t('webCheck.applyTitle')}</Text>
      <Text size="sm" c="dimmed" mb="sm">
        {t('webCheck.applyIntro')}
      </Text>

      {isLoading ? null : connection && !reconnect ? (
        <Connected connection={connection} canApprove={canApprove} onReconnect={() => setReconnect(true)} />
      ) : !canApprove ? (
        <Text size="sm">{t('webCheck.applyAskOwner')}</Text>
      ) : null}

      {showForm && (
        <ConnectForm
          defaultSite={check.report?.finalUrl ?? check.url}
          onDone={() => {
            setReconnect(false);
            void queryClient.invalidateQueries({ queryKey: ['website-connection'] });
          }}
          onCancel={connection ? () => setReconnect(false) : undefined}
        />
      )}

      {connection && connection.status === 'connected' && !reconnect && canFixPages(connection.platform) && <Changes check={check} canApprove={canApprove} />}
      {connection && !reconnect && !canFixPages(connection.platform) ? (
        <Text size="sm" c="dimmed">
          {t('webCheck.reason_blog_only', { platform: platformName(connection.platform) })}
        </Text>
      ) : null}
    </Card>
  );
}

function Changes({ check, canApprove }: { check: WebsiteCheck; canApprove: boolean }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const key = ['website-changes', check.id];
  const { data: changes = [] } = useQuery({ queryKey: key, queryFn: () => WebsiteCheckService.changes(check.id) });
  const [picked, setPicked] = useState<Set<string>>(new Set());

  // Waiting changes start ticked; the owner unticks what they don't want.
  const waitingIds = changes.filter((c) => c.status === 'proposed').map((c) => c.id).join(',');
  useEffect(() => {
    setPicked(new Set(waitingIds ? waitingIds.split(',') : []));
  }, [waitingIds]);

  const refresh = (list: WebsiteChange[]) => queryClient.setQueryData(key, list);
  const onError = (err: Error) => notifications.show({ color: 'red', message: err.message });
  const prepare = useMutation({ mutationFn: () => WebsiteCheckService.prepareChanges(check.id), onSuccess: refresh, onError });
  const apply = useMutation({
    mutationFn: () => WebsiteCheckService.applyChanges([...picked]),
    onSuccess: (done) => {
      const failed = done.filter((c) => c.status === 'failed').length;
      notifications.show({
        color: failed ? 'orange' : 'green',
        message: t('webCheck.applyDone', { n: done.length - failed, failed }),
      });
      void queryClient.invalidateQueries({ queryKey: key });
      void queryClient.invalidateQueries({ queryKey: ['website-connection'] });
    },
    onError,
  });
  const undo = useMutation({
    mutationFn: (id: string) => WebsiteCheckService.undoChange(id),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: key }),
    onError,
  });

  const open = changes.filter((c) => c.status === 'proposed' || c.status === 'failed' || c.status === 'undone');
  const applied = changes.filter((c) => c.status === 'applied');
  const manual = changes.filter((c) => c.status === 'skipped');
  const toggle = (id: string) =>
    setPicked((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <Stack gap="md">
      <Group gap="xs">
        <Button
          size="sm"
          variant={changes.length ? 'default' : 'filled'}
          leftSection={<IconRefresh size={16} />}
          loading={prepare.isPending}
          disabled={!check.fixPack}
          onClick={() => prepare.mutate()}
        >
          {changes.length ? t('webCheck.applyPrepareAgain') : t('webCheck.applyPrepare')}
        </Button>
        {!check.fixPack && (
          <Text size="xs" c="dimmed">
            {t('webCheck.applyNeedsFixes')}
          </Text>
        )}
      </Group>

      {open.length > 0 && (
        <div>
          <Text size="sm" fw={600} mb={6}>
            {t('webCheck.applyWaiting', { n: open.length })}
          </Text>
          <Stack gap="sm">
            {open.map((c) => (
              <Group key={c.id} align="flex-start" wrap="nowrap" gap="sm">
                {canApprove && <Checkbox mt={3} checked={picked.has(c.id)} onChange={() => toggle(c.id)} aria-label={`${fieldLabel(t, c.field)} ${shortUrl(c.url)}`} />}
                <ChangeText change={c} />
              </Group>
            ))}
          </Stack>
          {canApprove ? (
            <Button mt="sm" size="sm" leftSection={<IconCheck size={16} />} disabled={!picked.size} loading={apply.isPending} onClick={() => apply.mutate()}>
              {t('webCheck.applyButton', { n: picked.size })}
            </Button>
          ) : (
            <Text size="sm" c="dimmed" mt="sm">
              {t('webCheck.applyAskOwnerApprove')}
            </Text>
          )}
        </div>
      )}

      {applied.length > 0 && (
        <div>
          <Text size="sm" fw={600} mb={6}>
            {t('webCheck.applyApplied', { n: applied.length })}
          </Text>
          <Stack gap="sm">
            {applied.map((c) => (
              <Group key={c.id} align="flex-start" justify="space-between" wrap="nowrap" gap="sm">
                <ChangeText change={c} />
                {canApprove && (
                  <Button
                    size="compact-xs"
                    variant="subtle"
                    leftSection={<IconArrowBackUp size={12} />}
                    loading={undo.isPending && undo.variables === c.id}
                    onClick={() => undo.mutate(c.id)}
                  >
                    {t('webCheck.applyUndo')}
                  </Button>
                )}
              </Group>
            ))}
          </Stack>
        </div>
      )}

      {manual.length > 0 && (
        <div>
          <Text size="sm" fw={600}>
            {t('webCheck.applyManual', { n: manual.length })}
          </Text>
          <Text size="xs" c="dimmed" mb={6}>
            {t('webCheck.applyManualHelp')}
          </Text>
          <Stack gap={4}>
            {manual.map((c) => (
              <Text key={c.id} size="sm">
                <Anchor href={c.url} target="_blank" rel="noopener noreferrer" size="sm">
                  {shortUrl(c.url)}
                </Anchor>{' '}
                · {fieldLabel(t, c.field)}:{' '}
                <Text span c="dimmed" size="sm">
                  {reasonText(t, c.error)}
                </Text>
              </Text>
            ))}
          </Stack>
          {manual.some((c) => c.error === 'yoast_locked') && (
            <>
              <Text size="xs" c="dimmed" mt="sm">
                {t('webCheck.applyYoastSnippet')}
              </Text>
              <Code block mt={4} style={{ whiteSpace: 'pre-wrap' }}>
                {YOAST_SNIPPET}
              </Code>
            </>
          )}
        </div>
      )}

      {changes.length > 0 && !open.length && !applied.length && !manual.length && <Text size="sm">{t('webCheck.applyNothing')}</Text>}
    </Stack>
  );
}

function ChangeText({ change: c }: { change: WebsiteChange }) {
  const { t } = useT();
  return (
    <div style={{ minWidth: 0, flex: 1 }}>
      <Group gap={6}>
        <Text size="sm" fw={600}>
          {fieldLabel(t, c.field)}
        </Text>
        <Anchor href={c.url} target="_blank" rel="noopener noreferrer" size="xs" style={{ wordBreak: 'break-all' }}>
          {c.field === 'alt' ? c.target.label || shortUrl(c.url) : shortUrl(c.url)}
        </Anchor>
        {c.status === 'undone' && (
          <Badge size="xs" variant="light" color="neutral">
            {t('webCheck.applyUndone')}
          </Badge>
        )}
        {c.status === 'applied' && c.appliedAt && (
          <Text size="xs" c="dimmed">
            {dayjs(c.appliedAt).format('D MMM, HH:mm')}
          </Text>
        )}
      </Group>
      <Text size="sm" c="dimmed" td={c.status === 'applied' ? 'line-through' : undefined}>
        {c.before ?? t('webCheck.fixNone')}
      </Text>
      <Text size="sm">→ {c.after}</Text>
      {c.status === 'failed' && c.error && (
        <Text size="xs" c="danger">
          {c.error}
        </Text>
      )}
    </div>
  );
}
