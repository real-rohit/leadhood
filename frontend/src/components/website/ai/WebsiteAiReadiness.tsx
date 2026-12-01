'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Anchor, Badge, Button, Card, CopyButton, Group, List, Stack, Table, Text, TextInput, Textarea } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconCheck, IconRefresh, IconX } from '@tabler/icons-react';
import dayjs from 'dayjs';
import { useT, type AppKey } from '@/i18n/app';
import { AiWebsiteService, type AiFix } from '@/services/ai-answers.service';

const FIX_KEYS: Record<AiFix, AppKey> = {
  robots_blocks_search: 'webAiAnswers.fix.robots',
  firewall_blocks: 'webAiAnswers.fix.firewall',
  no_llms_txt: 'webAiAnswers.fix.llms',
  no_business_schema: 'webAiAnswers.fix.business',
  no_faq_schema: 'webAiAnswers.fix.faq',
  no_article_schema: 'webAiAnswers.fix.article',
};

/** Where to make the change, for the platform the website runs on. */
function platformTip(fix: AiFix, platform: string | null): AppKey | null {
  if (fix === 'robots_blocks_search') return platform === 'wordpress' ? 'webAiAnswers.tip.robotsWp' : platform === 'shopify' ? 'webAiAnswers.tip.robotsShopify' : 'webAiAnswers.tip.robotsOther';
  if (fix === 'firewall_blocks') return 'webAiAnswers.tip.firewall';
  if (fix === 'no_llms_txt') return platform === 'wordpress' ? 'webAiAnswers.tip.llmsWp' : platform === 'shopify' ? 'webAiAnswers.tip.llmsShopify' : 'webAiAnswers.tip.llmsOther';
  if (fix === 'no_business_schema') return 'webAiAnswers.tip.business';
  if (fix === 'no_faq_schema' || fix === 'no_article_schema') return platform === 'wordpress' ? 'webAiAnswers.tip.schemaWp' : 'webAiAnswers.tip.schemaOther';
  return null;
}

const yes = (ok: boolean) => (ok ? <IconCheck size={16} color="var(--mantine-color-teal-6)" /> : <IconX size={16} color="var(--mantine-color-red-6)" />);

/**
 * G12.5: whether the business's own website (WordPress, Shopify, any site) is ready for AI
 * answers, from the latest website check: AI crawlers let in, firewall, llms.txt, structured
 * data, and what to fix where.
 */
export function WebsiteAiReadiness({ canEdit }: { canEdit: boolean }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const { data } = useQuery({
    queryKey: ['website-ai'],
    queryFn: () => AiWebsiteService.status(),
    refetchInterval: (q) => (q.state.data?.running ? 5000 : false),
  });
  const [url, setUrl] = useState('');
  const check = useMutation({
    mutationFn: (u: string) => AiWebsiteService.check(u),
    onSuccess: () => {
      notifications.show({ color: 'green', message: t('webAiAnswers.webChecking') });
      void queryClient.invalidateQueries({ queryKey: ['website-ai'] });
    },
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });
  if (!data) return null;
  const ai = data.ai;
  const target = url.trim() || data.siteUrl || '';

  return (
    <Stack>
      <Text size="sm" c="dimmed" maw={760}>
        {t('webAiAnswers.webIntro')}
      </Text>
      {canEdit ? (
        <Group align="flex-end">
          <TextInput
            style={{ flex: 1, maxWidth: 420 }}
            label={t('webAiAnswers.webUrl')}
            placeholder={data.siteUrl ?? 'www.yourbusiness.com'}
            value={url}
            onChange={(e) => setUrl(e.currentTarget.value)}
          />
          <Button leftSection={<IconRefresh size={16} />} disabled={!target} loading={check.isPending || data.running} onClick={() => check.mutate(target)}>
            {ai ? t('webAiAnswers.webRecheck') : t('webAiAnswers.webCheck')}
          </Button>
        </Group>
      ) : null}
      {data.running ? <Text size="sm">{t('webAiAnswers.webRunning')}</Text> : null}
      {!ai ? (
        <Text size="sm" c="dimmed">
          {t('webAiAnswers.webNone')}
        </Text>
      ) : (
        <>
          <Group gap="xs">
            <Badge size="lg" color={ai.score >= 80 ? 'teal' : ai.score >= 50 ? 'orange' : 'red'} variant="light">
              {t('webAiAnswers.webScore', { n: ai.score })}
            </Badge>
            <Text size="xs" c="dimmed">
              {t('webAiAnswers.webChecked', { site: data.check?.url ?? '', date: dayjs(ai.checkedAt).format('D MMM') })}{' '}
              <Anchor component={Link} href="/dashboard/website/check" size="xs">
                {t('webAiAnswers.webFull')}
              </Anchor>
            </Text>
          </Group>

          {ai.fixes.length ? (
            <Card withBorder radius="md" p="md">
              <Text fw={500} mb="xs">
                {t('webAiAnswers.webFixes')}
              </Text>
              <Stack gap="sm">
                {ai.fixes.map((f) => {
                  const tip = platformTip(f, data.platform);
                  return (
                    <div key={f}>
                      <Text size="sm" fw={500}>
                        {t(FIX_KEYS[f], {
                          bots: ai.bots.filter((b) => !b.allowed).map((b) => b.agent).join(', '),
                          firewall: ai.firewall.filter((x) => x.blocked).map((x) => x.agent).join(', '),
                        })}
                      </Text>
                      {tip ? (
                        <Text size="xs" c="dimmed">
                          {t(tip)}
                        </Text>
                      ) : null}
                    </div>
                  );
                })}
              </Stack>
            </Card>
          ) : (
            <Alert color="teal" variant="light">
              <Text size="sm">{t('webAiAnswers.webAllGood')}</Text>
            </Alert>
          )}

          <Card withBorder radius="md" p="md">
            <Text fw={500} mb="xs">
              {t('webAiAnswers.webBots')}
            </Text>
            <Table.ScrollContainer minWidth={420}>
              <Table verticalSpacing={4}>
                <Table.Tbody>
                  {ai.bots.map((b) => {
                    const blockedByFirewall = ai.firewall.some((x) => x.agent === b.agent && x.blocked);
                    return (
                      <Table.Tr key={b.agent}>
                        <Table.Td>
                          <Text size="sm">{b.engine}</Text>
                          <Text size="xs" c="dimmed">
                            {b.agent}
                          </Text>
                        </Table.Td>
                        <Table.Td w={40}>{yes(b.allowed && !blockedByFirewall)}</Table.Td>
                      </Table.Tr>
                    );
                  })}
                </Table.Tbody>
              </Table>
            </Table.ScrollContainer>
            <Text size="xs" c="dimmed" mt="xs">
              {ai.training.some((x) => !x.allowed) ? t('webAiAnswers.webTrainingBlocked') : t('webAiAnswers.webTrainingAllowed')}
            </Text>
          </Card>

          <Card withBorder radius="md" p="md">
            <Text fw={500} mb="xs">
              {t('webAiAnswers.webMore')}
            </Text>
            <List size="sm" spacing={4}>
              <List.Item icon={yes(ai.llmsTxt)}>{t('webAiAnswers.webLlms')}</List.Item>
              <List.Item icon={yes(ai.schema.business)}>{t('webAiAnswers.webSchemaBusiness')}</List.Item>
              <List.Item icon={yes(ai.schema.faq > 0)}>{t('webAiAnswers.webSchemaFaq', { n: ai.schema.faq })}</List.Item>
              <List.Item icon={yes(ai.schema.article > 0)}>{t('webAiAnswers.webSchemaArticle', { n: ai.schema.article })}</List.Item>
            </List>
          </Card>

          {ai.llms ? (
            <Card withBorder radius="md" p="md">
              <Group justify="space-between" mb="xs">
                <Text fw={500}>{t('webAiAnswers.webLlmsReady')}</Text>
                <CopyButton value={ai.llms}>
                  {({ copied, copy }) => (
                    <Button size="xs" variant="light" onClick={copy}>
                      {copied ? t('webAiAnswers.copied') : t('webAiAnswers.copy')}
                    </Button>
                  )}
                </CopyButton>
              </Group>
              <Text size="xs" c="dimmed" mb="xs">
                {t('webAiAnswers.webLlmsHelp')}
              </Text>
              <Textarea value={ai.llms} readOnly autosize minRows={4} maxRows={12} styles={{ input: { fontFamily: 'monospace', fontSize: 12 } }} />
            </Card>
          ) : null}
        </>
      )}
    </Stack>
  );
}
