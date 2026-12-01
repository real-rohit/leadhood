'use client';

import React, { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Badge, Button, Card, Group, List, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconWand } from '@tabler/icons-react';
import { useT, type AppKey } from '@/i18n/app';
import { BLOCK_LABELS, SITE_THEMES, SitesService, type ArtProposal, type MySite } from '@/services/sites.service';

/**
 * G3.5: the AI as art director. It proposes a style, the order of sections, their layouts and
 * the banner photos — never the words. Nothing changes until the owner applies it.
 */
export function SiteArtDirection({ mine, blocked, onApplied }: { mine: MySite; blocked: boolean; onApplied: (m: MySite) => void }) {
  const { t } = useT();
  const [proposal, setProposal] = useState<ArtProposal | null>(null);
  const onError = (err: Error) => notifications.show({ color: 'red', message: err.message });
  const propose = useMutation({ mutationFn: () => SitesService.proposeArt(), onSuccess: setProposal, onError });
  const apply = useMutation({
    mutationFn: (p: ArtProposal) => SitesService.applyArt(p),
    onSuccess: (m) => {
      setProposal(null);
      onApplied(m);
      notifications.show({ color: 'green', message: t('webMore.website.artApplied') });
    },
    onError,
  });

  const style = proposal && SITE_THEMES.find((s) => s.id === proposal.theme);
  const layoutName = (v: string) => t(`webMore.website.layout_${v}` as AppKey);

  return (
    <Card withBorder radius="md" p="md" maw={760} mb="md">
      <Group justify="space-between" align="flex-start" wrap="nowrap">
        <div>
          <Group gap={8}>
            <IconWand size={18} />
            <Text fw={600}>{t('webMore.website.artTitle')}</Text>
          </Group>
          <Text size="sm" c="dimmed" mt={4}>
            {t('webMore.website.artHelp')}
          </Text>
        </div>
        <Button variant="light" loading={propose.isPending} onClick={() => propose.mutate()}>
          {proposal ? t('webMore.website.artAgain') : t('webMore.website.artSuggest')}
        </Button>
      </Group>

      {proposal && (
        <Stack gap="sm" mt="md">
          <Group gap="xs">
            <Text fw={600}>
              {t('webMore.website.artStyle')}: {style?.label ?? proposal.theme}
            </Text>
            <Badge size="sm" variant="light" color={proposal.source === 'ai' ? 'info' : 'neutral'}>
              {proposal.source === 'ai' ? t('webMore.website.artByAi') : t('webMore.website.artByRules')}
            </Badge>
          </Group>
          {proposal.reason && <Text size="sm">{proposal.reason}</Text>}
          {proposal.pages.map((plan) => {
            const page = mine.pages.find((p) => p.id === plan.pageId);
            if (!page) return null;
            const byId = new Map(page.blocks.map((b) => [b.id, b]));
            return (
              <div key={plan.pageId}>
                <Text size="sm" fw={600}>
                  {page.title}
                </Text>
                <List size="sm" type="ordered" spacing={2}>
                  {plan.order.map((id) => {
                    const b = byId.get(id);
                    if (!b) return null;
                    const v = plan.variants[id];
                    return (
                      <List.Item key={id}>
                        {BLOCK_LABELS[b.type] ?? b.type}
                        {typeof b.heading === 'string' && b.heading ? ` — ${b.heading}` : ''}
                        {v && v !== 'auto' ? <Text span c="dimmed">{` (${layoutName(v)})`}</Text> : null}
                      </List.Item>
                    );
                  })}
                </List>
              </div>
            );
          })}
          <Text size="xs" c="dimmed">
            {t('webMore.website.artNote', { n: Object.keys(proposal.focus).length })}
          </Text>
          <Group>
            <Button loading={apply.isPending} disabled={blocked} onClick={() => apply.mutate(proposal)}>
              {t('webMore.website.artApply')}
            </Button>
            {blocked && (
              <Text size="xs" c="dimmed">
                {t('webMore.website.saveFirst')}
              </Text>
            )}
          </Group>
        </Stack>
      )}
    </Card>
  );
}
