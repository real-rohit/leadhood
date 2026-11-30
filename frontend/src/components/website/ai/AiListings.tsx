'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Anchor, Badge, Button, Card, Group, SegmentedControl, SimpleGrid, Stack, Text, TextInput } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconExternalLink, IconRefresh } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { AiWebsiteService, type AiListing, type AiListings as Listings } from '@/services/ai-answers.service';

/** One listing: listed / to do / not needed, the profile link, and whether its details match. */
function ListingRow({ item, canEdit, onSaved }: { item: AiListing; canEdit: boolean; onSaved: (next: Listings) => void }) {
  const { t } = useT();
  const [url, setUrl] = useState(item.url ?? '');
  const save = useMutation({
    mutationFn: (input: { url?: string | null; status?: AiListing['status'] }) => AiWebsiteService.setListing(item.site, input),
    onSuccess: onSaved,
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });
  const c = item.check;
  const detail = (label: string, ok: boolean | null) =>
    ok === null ? null : (
      <Badge key={label} size="sm" variant="light" color={ok ? 'teal' : 'red'}>
        {ok ? t('webAiAnswers.lsMatch', { what: label }) : t('webAiAnswers.lsDiffers', { what: label })}
      </Badge>
    );
  return (
    <Card withBorder radius="md" p="sm">
      <Group justify="space-between" align="flex-start" gap="xs">
        <div style={{ minWidth: 0 }}>
          <Group gap={6}>
            <Text fw={500} size="sm">
              {item.name}
            </Text>
            {item.aiCited ? (
              <Badge size="xs" variant="light" color="grape">
                {t('webAiAnswers.lsCited', { n: item.aiCited })}
              </Badge>
            ) : null}
          </Group>
          {item.addUrl && item.status === 'todo' ? (
            <Anchor href={item.addUrl} target="_blank" rel="noopener noreferrer" size="xs">
              {t('webAiAnswers.lsAdd')} <IconExternalLink size={11} />
            </Anchor>
          ) : null}
        </div>
        {canEdit ? (
          <SegmentedControl
            size="xs"
            value={item.status}
            onChange={(v) => save.mutate({ status: v as AiListing['status'] })}
            data={[
              { value: 'todo', label: t('webAiAnswers.lsTodo') },
              { value: 'listed', label: t('webAiAnswers.lsListed') },
              { value: 'skip', label: t('webAiAnswers.lsSkip') },
            ]}
          />
        ) : (
          <Badge variant="light">{t(item.status === 'listed' ? 'webAiAnswers.lsListed' : item.status === 'skip' ? 'webAiAnswers.lsSkip' : 'webAiAnswers.lsTodo')}</Badge>
        )}
      </Group>
      {item.status === 'listed' ? (
        <Stack gap={6} mt="xs">
          {canEdit ? (
            <Group gap="xs" align="flex-end" wrap="nowrap">
              <TextInput
                size="xs"
                style={{ flex: 1 }}
                placeholder={t('webAiAnswers.lsUrlPh')}
                aria-label={t('webAiAnswers.lsUrl')}
                value={url}
                onChange={(e) => setUrl(e.currentTarget.value)}
              />
              <Button size="xs" variant="default" disabled={url.trim() === (item.url ?? '')} loading={save.isPending} onClick={() => save.mutate({ url: url.trim() || null })}>
                {t('webAiAnswers.lsSave')}
              </Button>
            </Group>
          ) : item.url ? (
            <Anchor href={item.url} target="_blank" rel="noopener noreferrer" size="xs">
              {item.url}
            </Anchor>
          ) : null}
          {c ? (
            c.reachable ? (
              <Group gap={6}>
                {[detail(t('webAiAnswers.lsName'), c.name), detail(t('webAiAnswers.lsPhone'), c.phone), detail(t('webAiAnswers.lsCity'), c.city)]}
              </Group>
            ) : (
              <Text size="xs" c="dimmed">
                {t('webAiAnswers.lsUnreadable')}
              </Text>
            )
          ) : item.url ? null : (
            <Text size="xs" c="dimmed">
              {t('webAiAnswers.lsNoUrl')}
            </Text>
          )}
        </Stack>
      ) : null}
    </Card>
  );
}

/**
 * G12.6: the business on the sites AI answers read (Google Business Profile, JustDial,
 * IndiaMART…, and the sites AI cited for its questions), with the name, phone and city checked.
 */
export function AiListings({ canEdit }: { canEdit: boolean }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const { data } = useQuery({ queryKey: ['ai-listings'], queryFn: () => AiWebsiteService.listings() });
  const set = (next: Listings) => queryClient.setQueryData(['ai-listings'], next);
  const checkAll = useMutation({
    mutationFn: () => AiWebsiteService.checkListings(),
    onSuccess: set,
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });
  if (!data) return null;
  const standard = data.items.filter((i) => i.kind === 'standard');
  const cited = data.items.filter((i) => i.kind === 'cited');
  return (
    <Stack>
      <Text size="sm" c="dimmed" maw={760}>
        {t('webAiAnswers.lsIntro')}
      </Text>
      <Card withBorder radius="md" p="md">
        <Group justify="space-between" align="flex-start">
          <div>
            <Text size="sm" fw={500}>
              {t('webAiAnswers.lsSame')}
            </Text>
            <Text size="sm">{[data.nap.name, ...data.nap.phones, data.nap.city].filter(Boolean).join(' · ') || t('webAiAnswers.lsNoNap')}</Text>
          </div>
          <Group gap="xs">
            <Badge variant="light">{t('webAiAnswers.lsCountListed', { n: data.summary.listed })}</Badge>
            {data.summary.mismatches ? (
              <Badge variant="light" color="red">
                {t('webAiAnswers.lsCountWrong', { n: data.summary.mismatches })}
              </Badge>
            ) : null}
            {canEdit && data.summary.listed ? (
              <Button size="xs" variant="default" leftSection={<IconRefresh size={14} />} loading={checkAll.isPending} onClick={() => checkAll.mutate()}>
                {t('webAiAnswers.lsCheck')}
              </Button>
            ) : null}
          </Group>
        </Group>
      </Card>
      <SimpleGrid cols={{ base: 1, md: 2 }}>
        {standard.map((i) => (
          <ListingRow key={i.site} item={i} canEdit={canEdit} onSaved={set} />
        ))}
      </SimpleGrid>
      {cited.length ? (
        <>
          <div>
            <Text fw={500}>{t('webAiAnswers.lsCitedTitle')}</Text>
            <Text size="xs" c="dimmed">
              {t('webAiAnswers.lsCitedHelp')}
            </Text>
          </div>
          <SimpleGrid cols={{ base: 1, md: 2 }}>
            {cited.map((i) => (
              <ListingRow key={i.site} item={i} canEdit={canEdit} onSaved={set} />
            ))}
          </SimpleGrid>
        </>
      ) : null}
    </Stack>
  );
}
