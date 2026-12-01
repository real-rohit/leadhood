'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Box, Button, Card, Group, Loader, Modal, Select, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ActionButtonsApi,
  type ButtonActionView,
  type ButtonContext,
  type ButtonPlace,
  type ButtonView,
} from '@/services/action-buttons.service';
import { OpsFormsService, type OpsFormSubmission } from '@/services/operations.service';
import { dashboardLinkHref } from '@/components/custom-dashboards/links';
import { useTeamMembers, memberOptions } from '@/components/task-engine/settings/useTaskEngineRefs';
import { useTe } from '@/i18n/task-engine';
import { buttonColor, ButtonIcon } from './buttonLook';

export const MY_BUTTONS_KEY = 'action-buttons-mine';

function dayKey(d: Date) {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Web URL that opens a form for a new entry, with answers filled in. */
export function formFillHref(formId: string, prefill: Record<string, unknown> = {}, locked: string[] = []) {
  const q = new URLSearchParams({ mode: 'fill' });
  if (Object.keys(prefill).length) q.set('prefill', JSON.stringify(prefill));
  // Answers from the record / task the button sits on open read-only.
  if (locked.length) q.set('locked', locked.join(','));
  return `/dashboard/operations/forms/${formId}?${q.toString()}`;
}

/** The first answers of an entry, so a person can tell entries apart. */
function summary(sub: OpsFormSubmission): string {
  const labels = new Map<string, string>();
  for (const f of sub.formSnapshot ?? []) if (f.key) labels.set(f.key, f.label || f.key);
  const parts: string[] = [];
  for (const [key, value] of Object.entries(sub.payload ?? {})) {
    if (typeof value !== 'string' && typeof value !== 'number') continue;
    if (String(value).trim() === '') continue;
    parts.push(`${labels.get(key) ?? key}: ${value}`);
    if (parts.length === 3) break;
  }
  return parts.join(' · ');
}

function Entries({ formId, formName, range }: { formId: string; formName: string; range: 'today' | 'week' | 'all' }) {
  const { t, locale } = useTe();
  const now = new Date();
  const from = range === 'all' ? undefined : dayKey(range === 'week' ? new Date(now.getTime() - 6 * 86400_000) : now);
  const { data, isLoading } = useQuery({
    queryKey: ['action-button-entries', formId, range],
    queryFn: () => OpsFormsService.listSubmissions(formId, 1, 100, from ? { from, to: dayKey(now) } : {}),
  });
  const rows = data?.data ?? [];
  if (isLoading) return <Loader size="sm" />;
  return (
    <Stack gap="xs">
      {!rows.length && (
        <Text c="dimmed" ta="center" py="md">
          {t('ep.none')}
        </Text>
      )}
      {rows.map((sub) => (
        <Card key={sub.id} withBorder radius="md" p="sm">
          <Group justify="space-between" wrap="nowrap" align="flex-start">
            <Stack gap={2} style={{ minWidth: 0 }}>
              <Text size="sm" fw={600} style={{ wordBreak: 'break-word' }}>
                {summary(sub) || formName}
              </Text>
              <Text size="xs" c="dimmed">
                {new Date(sub.createdAt).toLocaleString(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                {sub.submitterName ? ` · ${t('ep.by', { name: sub.submitterName })}` : ''}
              </Text>
            </Stack>
            <Button
              component={Link}
              href={`/dashboard/operations/forms/${formId}?mode=fill&edit=${sub.id}`}
              size="xs"
              variant="light"
              style={{ flexShrink: 0 }}
            >
              {t('ep.edit')}
            </Button>
          </Group>
        </Card>
      ))}
    </Stack>
  );
}

/**
 * The owner's buttons for this screen (place) and what is open on it (ctx). Draws
 * nothing when the person has none. Pressing runs the button: server parts first
 * (one-tap entry, task, alert), then it opens what the button says.
 */
export function ActionButtonsBar({
  place,
  ctx = {},
  size = 'sm',
  vertical = false,
  px,
  py,
}: {
  place: ButtonPlace;
  ctx?: ButtonContext;
  size?: 'xs' | 'sm' | 'md';
  vertical?: boolean;
  /** Space around the row (only drawn when there are buttons). */
  px?: string | number;
  py?: string | number;
}) {
  const { t } = useTe();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { data } = useQuery({
    queryKey: [MY_BUTTONS_KEY, place, ctx],
    queryFn: () => ActionButtonsApi.mine(place, ctx),
    staleTime: 60_000,
    retry: false,
  });
  const [asking, setAsking] = useState<ButtonView | null>(null);
  const [assignee, setAssignee] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [entries, setEntries] = useState<{ formId: string; formName: string; range: 'today' | 'week' | 'all'; title: string } | null>(null);
  const members = useTeamMembers();
  const buttons = data?.data ?? [];
  if (!buttons.length) return null;

  const openClient = (actions: ButtonActionView[]) => {
    for (const a of actions) {
      if (a.type === 'open_form') {
        if (a.canStart) {
          router.push(formFillHref(a.formId, a.prefill, a.locked ?? []));
          return;
        }
        if (a.showEntries !== 'none') {
          setEntries({ formId: a.formId, formName: a.formName, range: a.showEntries, title: a.formName });
          return;
        }
      } else if (a.type === 'open_page') {
        const href = dashboardLinkHref(a.page, a.filters);
        if (href) {
          router.push(href);
          return;
        }
      } else if (a.type === 'open_link') {
        window.open(a.url, '_blank', 'noopener,noreferrer');
        return;
      }
    }
  };

  const press = async (b: ButtonView, picked: string | null) => {
    if (!b.runOnServer) {
      openClient(b.actions);
      return;
    }
    setBusy(b.id);
    try {
      const res = await ActionButtonsApi.run(b.id, { ...ctx, assigneeId: picked });
      const failed = res.results.find((r) => r.ok === false);
      if (failed && res.then[0]?.type === 'open_form') {
        notifications.show({ color: 'yellow', message: t('ab.run.formOpened') });
      } else {
        notifications.show({ color: 'green', message: t('ab.run.done', { name: b.label }) });
      }
      void queryClient.invalidateQueries({ queryKey: ['action-button-entries'] });
      openClient(res.then);
    } catch (err) {
      notifications.show({
        color: 'red',
        message: err instanceof Error ? err.message : t('ab.run.failed'),
      });
    } finally {
      setBusy(null);
    }
  };

  const tap = (b: ButtonView) => {
    if (b.confirm || b.pickAssignee) {
      setAssignee(null);
      setAsking(b);
      return;
    }
    void press(b, null);
  };

  const entriesOf = (b: ButtonView) => {
    const a = b.actions[0];
    return a?.type === 'open_form' && a.canStart && a.showEntries !== 'none' ? a : null;
  };

  const Wrap = vertical ? Stack : Group;
  return (
    <>
      <Box px={px} py={py}>
      <Wrap gap="xs" {...(vertical ? {} : { wrap: 'wrap' as const })}>
        {buttons.map((b) => {
          const list = entriesOf(b);
          return (
            <Group key={b.id} gap={4} wrap="nowrap">
              <Button
                size={size}
                color={buttonColor(b.color)}
                leftSection={<ButtonIcon name={b.icon} fallback={b.actions[0]?.type} size={16} />}
                loading={busy === b.id}
                onClick={() => tap(b)}
                fullWidth={vertical}
                justify={vertical ? 'flex-start' : undefined}
              >
                {b.label}
              </Button>
              {list && (
                <Button
                  size={size}
                  variant="light"
                  color={buttonColor(b.color)}
                  onClick={() =>
                    setEntries({
                      formId: list.formId,
                      formName: list.formName,
                      range: list.showEntries as 'today' | 'week' | 'all',
                      title: list.formName,
                    })
                  }
                >
                  {t('ep.entries')}
                </Button>
              )}
            </Group>
          );
        })}
      </Wrap>
      </Box>

      <Modal opened={!!asking} onClose={() => setAsking(null)} title={asking?.label ?? ''} centered>
        {asking && (
          <Stack>
            <Text>{asking.confirm && asking.confirm !== asking.label ? asking.confirm : t('ab.run.sure')}</Text>
            {asking.actions.map((a, i) =>
              a.type === 'notify' ? (
                <Text key={i} size="sm" c="dimmed" style={{ whiteSpace: 'pre-wrap' }}>
                  {a.text}
                </Text>
              ) : a.type === 'give_task' ? (
                <Text key={i} size="sm" c="dimmed">
                  {a.title}
                </Text>
              ) : null,
            )}
            {asking.pickAssignee && (
              <Select
                label={t('ab.run.pick')}
                data={memberOptions(members.data)}
                value={assignee}
                onChange={setAssignee}
                searchable
              />
            )}
            <Group justify="flex-end">
              <Button
                disabled={asking.pickAssignee && !assignee}
                onClick={() => {
                  const b = asking;
                  setAsking(null);
                  void press(b, assignee);
                }}
              >
                {t('ab.run.go')}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>

      <Modal
        opened={!!entries}
        onClose={() => setEntries(null)}
        title={
          entries
            ? entries.range === 'today'
              ? t('ep.myToday', { name: entries.title })
              : entries.range === 'week'
                ? t('ab.entriesWeek')
                : t('ab.entriesAll')
            : ''
        }
        size="lg"
      >
        {entries && <Entries formId={entries.formId} formName={entries.formName} range={entries.range} />}
      </Modal>
    </>
  );
}
