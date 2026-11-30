'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Badge,
  Button,
  Card,
  Group,
  Modal,
  Stack,
  Text,
  TextInput,
  Textarea,
} from '@mantine/core';
import { DateTimePicker } from '@mantine/dates';
import { notifications } from '@mantine/notifications';
import { IconBulb, IconDiscount2, IconPencil, IconPlus, IconSparkles } from '@tabler/icons-react';
import dayjs from 'dayjs';
import { useT } from '@/i18n/app';
import { MarketingOffer, OfferIdea, SocialService, isSocialApprover } from '@/services/social.service';
import { useAuthStore } from '@/store/auth.store';

const OFFERS_KEY = ['social-offers'];
const STATE_COLOR = { live: 'success', upcoming: 'info', ended: 'neutral', archived: 'neutral' } as const;

type Draft = { title: string; details: string; occasion: string; startsAt: Date | null; endsAt: Date | null };

const emptyDraft = (): Draft => ({ title: '', details: '', occasion: '', startsAt: new Date(), endsAt: null });

/** AI planner → Offers (G2.1): dated offers the AI may announce, exactly as written. */
export function SocialOffersCard() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const approver = isSocialApprover(useAuthStore((s) => s.userProfile?.role));
  const { data: offers = [] } = useQuery({ queryKey: OFFERS_KEY, queryFn: () => SocialService.offers.list() });
  const [editing, setEditing] = useState<MarketingOffer | 'new' | null>(null);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const ideas = useMutation({ mutationFn: () => SocialService.offers.ideas(), onError: (e: Error) => notifications.show({ color: 'red', message: e.message }) });
  const hasLive = offers.some((o) => o.state === 'live' || o.state === 'upcoming');
  const pickIdea = (i: OfferIdea) => {
    setDraft({
      title: i.title,
      details: i.details,
      occasion: i.occasion,
      startsAt: new Date(),
      endsAt: dayjs().add(i.days, 'day').endOf('day').toDate(),
    });
    setEditing('new');
  };

  const onError = (err: Error) => notifications.show({ color: 'red', message: err.message });
  const done = () => {
    queryClient.invalidateQueries({ queryKey: OFFERS_KEY });
    setEditing(null);
  };
  const save = useMutation({
    mutationFn: () => {
      const body = {
        title: draft.title.trim(),
        details: draft.details.trim(),
        occasion: draft.occasion.trim() || null,
        startsAt: (draft.startsAt ?? new Date()).toISOString(),
        endsAt: draft.endsAt ? draft.endsAt.toISOString() : null,
      };
      return editing && editing !== 'new'
        ? SocialService.offers.update(editing.id, body)
        : SocialService.offers.create(body);
    },
    onSuccess: done,
    onError,
  });
  const stop = useMutation({
    mutationFn: (id: string) => SocialService.offers.stop(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: OFFERS_KEY }),
    onError,
  });

  const open = (offer: MarketingOffer | null) => {
    setDraft(
      offer
        ? {
            title: offer.title,
            details: offer.details,
            occasion: offer.occasion ?? '',
            startsAt: new Date(offer.startsAt),
            endsAt: offer.endsAt ? new Date(offer.endsAt) : null,
          }
        : emptyDraft(),
    );
    setEditing(offer ?? 'new');
  };

  const stateLabel: Record<MarketingOffer['state'], string> = {
    live: t('webMore.social.offerStateLive'),
    upcoming: t('webMore.social.offerStateUpcoming'),
    ended: t('webMore.social.offerStateEnded'),
    archived: t('webMore.social.offerStateArchived'),
  };
  // On and upcoming first; the history after.
  const sorted = [...offers].sort(
    (a, b) =>
      Number(a.state === 'ended' || a.state === 'archived') - Number(b.state === 'ended' || b.state === 'archived'),
  );

  return (
    <Card withBorder radius="md" p="md" id="social-offers">
      <Group justify="space-between" mb={4}>
        <Group gap={8}>
          <IconDiscount2 size={18} />
          <Text fw={600}>{t('webMore.social.offersTitle')}</Text>
        </Group>
        {approver && (
          <Button size="compact-sm" variant="light" leftSection={<IconPlus size={14} />} onClick={() => open(null)}>
            {t('webMore.social.offerNew')}
          </Button>
        )}
      </Group>
      <Text size="xs" c="dimmed" mb="sm">
        {t('webMore.social.offersHelp')}
        {!approver && ` ${t('webMore.social.offerOnlyApprovers')}`}
      </Text>
      {!hasLive && approver && (
        <Alert color="warning" variant="light" p="sm" mb="sm" icon={<IconBulb size={18} />}>
          <Text size="sm" fw={500}>{t('webMore.social.offerNudge')}</Text>
          <Text size="xs" c="dimmed" mb="xs">{t('webMore.social.offerNudgeHelp')}</Text>
          <Group gap="xs">
            <Button size="xs" leftSection={<IconPlus size={14} />} onClick={() => open(null)}>
              {t('webMore.social.offerNew')}
            </Button>
            <Button size="xs" variant="light" leftSection={<IconSparkles size={14} />} loading={ideas.isPending} onClick={() => ideas.mutate()}>
              {t('webMore.social.offerIdeas')}
            </Button>
          </Group>
        </Alert>
      )}
      {hasLive && approver && !ideas.data && (
        <Button size="compact-xs" variant="subtle" mb="xs" leftSection={<IconSparkles size={12} />} loading={ideas.isPending} onClick={() => ideas.mutate()}>
          {t('webMore.social.offerIdeas')}
        </Button>
      )}
      {ideas.data && ideas.data.ideas.length > 0 && (
        <Stack gap={6} mb="sm">
          <Text size="xs" c="dimmed">{t('webMore.social.offerIdeasHelp')}</Text>
          {ideas.data.ideas.map((i, n) => (
            <Card key={n} withBorder radius="sm" p="xs">
              <Group justify="space-between" wrap="nowrap" align="flex-start" gap="xs">
                <div style={{ minWidth: 0 }}>
                  <Group gap={6}>
                    <Text size="sm" fw={600}>{i.title}</Text>
                    {i.occasion && <Badge size="xs" variant="light">{i.occasion}</Badge>}
                    <Badge size="xs" variant="outline" color="neutral">{t('webMore.social.offerIdeaDays', { n: i.days })}</Badge>
                  </Group>
                  <Text size="xs" c="dimmed">{i.details}</Text>
                </div>
                <Button size="compact-xs" variant="light" onClick={() => pickIdea(i)}>
                  {t('webMore.social.offerIdeaUse')}
                </Button>
              </Group>
            </Card>
          ))}
        </Stack>
      )}
      {sorted.length === 0 ? (
        <Text size="sm" c="dimmed">
          {t('webMore.social.offersNone')}
        </Text>
      ) : (
        <Stack gap={6}>
          {sorted.slice(0, 12).map((o) => (
            <Group key={o.id} justify="space-between" wrap="nowrap" gap="xs">
              <div style={{ minWidth: 0 }}>
                <Group gap={6} wrap="nowrap">
                  <Text size="sm" fw={500} truncate>
                    {o.title}
                  </Text>
                  <Badge size="xs" variant="light" color={STATE_COLOR[o.state]}>
                    {stateLabel[o.state]}
                  </Badge>
                </Group>
                <Text size="xs" c="dimmed" truncate>
                  {[
                    o.occasion,
                    o.state === 'upcoming' ? t('webMore.social.offerFrom', { date: dayjs(o.startsAt).format('D MMM') }) : null,
                    o.endsAt ? t('webMore.social.offerUntil', { date: dayjs(o.endsAt).format('D MMM, HH:mm') }) : null,
                    o.details,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </Text>
              </div>
              {approver && (o.state === 'live' || o.state === 'upcoming') && (
                <Group gap={4} wrap="nowrap">
                  <Button size="compact-xs" variant="subtle" onClick={() => open(o)} aria-label={t('webMore.social.offerEdit')}>
                    <IconPencil size={14} />
                  </Button>
                  <Button
                    size="compact-xs"
                    variant="subtle"
                    color="red"
                    loading={stop.isPending && stop.variables === o.id}
                    onClick={async () => {
                      if (await askConfirm(t('webMore.social.offerStopConfirm'), { danger: true })) stop.mutate(o.id);
                    }}
                  >
                    {t('webMore.social.offerStop')}
                  </Button>
                </Group>
              )}
            </Group>
          ))}
        </Stack>
      )}

      <Modal
        opened={editing !== null}
        onClose={() => setEditing(null)}
        title={editing === 'new' ? t('webMore.social.offerNew') : t('webMore.social.offerEdit')}
      >
        <Stack gap="sm">
          <TextInput
            label={t('webMore.social.offerFieldTitle')}
            placeholder={t('webMore.social.offerFieldTitlePh')}
            maxLength={160}
            value={draft.title}
            onChange={(e) => {
              const value = e.currentTarget.value;
              setDraft((d) => ({ ...d, title: value }));
            }}
          />
          <Textarea
            label={t('webMore.social.offerFieldDetails')}
            placeholder={t('webMore.social.offerFieldDetailsPh')}
            autosize
            minRows={2}
            maxLength={1000}
            value={draft.details}
            onChange={(e) => {
              const value = e.currentTarget.value;
              setDraft((d) => ({ ...d, details: value }));
            }}
          />
          <TextInput
            label={t('webMore.social.offerFieldOccasion')}
            placeholder={t('webMore.social.offerFieldOccasionPh')}
            maxLength={80}
            value={draft.occasion}
            onChange={(e) => {
              const value = e.currentTarget.value;
              setDraft((d) => ({ ...d, occasion: value }));
            }}
          />
          <Group grow>
            <DateTimePicker
              label={t('webMore.social.offerFieldStart')}
              value={draft.startsAt}
              onChange={(v) => setDraft((d) => ({ ...d, startsAt: v ? new Date(v) : null }))}
            />
            <DateTimePicker
              label={t('webMore.social.offerFieldEnd')}
              placeholder={t('webMore.social.offerFieldEndPh')}
              clearable
              minDate={draft.startsAt ?? undefined}
              value={draft.endsAt}
              onChange={(v) => setDraft((d) => ({ ...d, endsAt: v ? new Date(v) : null }))}
            />
          </Group>
          <Group justify="flex-end">
            <Button onClick={() => save.mutate()} loading={save.isPending} disabled={!draft.title.trim()}>
              {t('app.save')}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Card>
  );
}
