'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Anchor, Badge, Box, Card, Group, Image, SimpleGrid, Stack, Text, Timeline, Title } from '@mantine/core';
import { IconCalendarTime, IconCheck, IconLanguage, IconPencil, IconSend } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { SocialService, type ContentProfile } from '@/services/social.service';
import { resolvePublicMediaUrl } from '@/utils/product-media';
import { CONTENT_LANGUAGES, contentLanguageKey } from './contentLanguage';
import { to12h } from './TimeChips';

/**
 * What the AI planner will do, in plain steps with the owner's own settings filled in (when it
 * runs, how many posts, in which language, approval, when and where they go out), plus the
 * drafts it already wrote that are waiting for approval.
 */
export function PlannerHowItWorks({ profile }: { profile: ContentProfile }) {
  const { t } = useT();
  const { data: channels = [] } = useQuery({
    queryKey: ['social-channels'],
    queryFn: () => SocialService.channels(),
    staleTime: 60_000,
  });
  const { data: waiting = [] } = useQuery({
    queryKey: ['social-posts', 'ai-waiting'],
    queryFn: () => SocialService.list({ status: 'pending_approval', limit: 30 }),
    select: (rows) => rows.filter((p) => p.source === 'ai'),
    refetchInterval: profile.lastRun?.status === 'running' ? 5000 : false,
  });
  const s = profile.strategy;
  const times = s.postingTimes.filter((pt) => pt.weekday === undefined).map((pt) => to12h(pt.time));
  const lang = CONTENT_LANGUAGES.find((l) => l.key === contentLanguageKey(s.language));
  const connected = channels.filter((c) => c.connected).map((c) => c.name);
  const { data: offers } = useQuery({ queryKey: ['social-offers'], queryFn: () => SocialService.offers.list() });
  const noOffers = offers !== undefined && !offers.some((o) => o.state === 'live' || o.state === 'upcoming');

  return (
    <Card withBorder radius="md" p="md">
      <Title order={4} mb={4}>{t('webMore.social.how.title')}</Title>
      <Text size="sm" c="dimmed" mb="md">{t('webMore.social.how.intro')}</Text>
      {noOffers && (
        <Text size="sm" mb="md">
          {t('webMore.social.offerNudge')}{' '}
          <Anchor
            component="button"
            type="button"
            size="sm"
            onClick={() => document.getElementById('social-offers')?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
          >
            {t('webMore.social.offerNudgeAdd')}
          </Anchor>
        </Text>
      )}
      <Timeline active={4} bulletSize={26} lineWidth={2}>
        <Timeline.Item bullet={<IconCalendarTime size={14} />} title={t('webMore.social.how.when')}>
          <Text size="sm" c="dimmed">
            {profile.autoPlan ? t('webMore.social.how.whenAuto') : t('webMore.social.how.whenManual')}
          </Text>
        </Timeline.Item>
        <Timeline.Item bullet={<IconPencil size={14} />} title={t('webMore.social.how.write', { n: s.postsPerWeek })}>
          <Text size="sm" c="dimmed">{t('webMore.social.how.writeHelp')}</Text>
        </Timeline.Item>
        <Timeline.Item bullet={<IconLanguage size={14} />} title={t('webMore.social.how.language', { lang: lang ? t(lang.label) : s.language })}>
          <Text size="sm" c="dimmed">{t('webMore.social.how.languageHelp')}</Text>
        </Timeline.Item>
        <Timeline.Item bullet={<IconCheck size={14} />} title={t('webMore.social.how.approve')}>
          <Text size="sm" c="dimmed">{t('webMore.social.how.approveHelp')}</Text>
        </Timeline.Item>
        <Timeline.Item bullet={<IconSend size={14} />} title={t('webMore.social.how.publish')}>
          <Text size="sm" c="dimmed">
            {times.length ? t('webMore.social.how.publishTimes', { times: times.join(', ') }) : t('webMore.social.how.publishNoTimes')}
          </Text>
          <Text size="sm" c="dimmed">
            {connected.length ? t('webMore.social.how.publishTo', { names: connected.join(', ') }) : t('webMore.social.how.noAccounts')}
          </Text>
        </Timeline.Item>
      </Timeline>

      <Box mt="lg">
        <Group justify="space-between" mb="xs">
          <Text fw={600} size="sm">{t('webMore.social.how.waiting', { n: waiting.length })}</Text>
          {waiting.length > 0 && (
            <Anchor component={Link} href="/dashboard/social?tab=posts" size="sm">
              {t('webMore.social.how.review')}
            </Anchor>
          )}
        </Group>
        {waiting.length === 0 ? (
          <Text size="sm" c="dimmed">{t('webMore.social.how.noneWaiting')}</Text>
        ) : (
          <SimpleGrid cols={{ base: 1, sm: 2, md: 3 }} spacing="sm">
            {waiting.slice(0, 6).map((p) => {
              const m = p.media[0];
              const src = m ? resolvePublicMediaUrl(m.url) : undefined;
              return (
                <Card key={p.id} withBorder radius="sm" p="xs">
                  <Stack gap={6}>
                    {src && m?.mediaType === 'video' ? (
                      <video src={src} muted playsInline preload="metadata" style={{ width: '100%', height: 110, objectFit: 'cover', borderRadius: 6 }} />
                    ) : src ? (
                      <Image src={src} h={110} radius="sm" fit="cover" alt="" />
                    ) : (
                      <Box h={110} style={{ borderRadius: 6, background: 'var(--mantine-color-default-hover)' }} />
                    )}
                    <Text size="sm" lineClamp={3}>{p.caption || t('webMore.social.how.noCaption')}</Text>
                    <Group gap={4}>
                      {p.scheduledAt && (
                        <Badge size="xs" variant="light" color="neutral">
                          {new Date(p.scheduledAt).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true })}
                        </Badge>
                      )}
                      {[...new Set(p.targets.map((x) => x.channel))].map((c) => (
                        <Badge key={c} size="xs" variant="light">{c}</Badge>
                      ))}
                    </Group>
                  </Stack>
                </Card>
              );
            })}
          </SimpleGrid>
        )}
      </Box>
    </Card>
  );
}
