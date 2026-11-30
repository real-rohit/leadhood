'use client';

import React from 'react';
import type { Editor } from '@tiptap/react';
import { Button, Divider, Group, Progress, Stack, Text, ThemeIcon, Title } from '@mantine/core';
import { IconCheck, IconAlertTriangle, IconX } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import type { BlogPost } from '@/services/blog.service';
import type { Analysis } from '@/lib/seo-analysis';
import { InboundLinks, LinkSuggestions } from './LinkSuggestions';

export type ChecklistAction = 'title' | 'cover' | 'summary' | 'keyphrase' | 'length' | 'alt' | 'fillins' | 'links' | 'seo';

type Item = { key: ChecklistAction; done: boolean; blocker?: boolean; label: string; help: string; fix: string };

const missingAlt = (html: string) => (html.match(/<img\b[^>]*>/gi) ?? []).filter((img) => !/\salt="[^"]+"/i.test(img)).length;

/**
 * G11.1: what to do before publishing, in plain words, each with a button that takes you there;
 * then the links Leadhood found (G11.2).
 */
export function ChecklistPanel({
  post: v,
  analysis,
  fillInsLeft,
  editor,
  published,
  onAction,
}: {
  post: BlogPost;
  analysis: Analysis;
  fillInsLeft: number;
  editor: Editor | null;
  published: boolean;
  onAction: (a: ChecklistAction) => void;
}) {
  const { t } = useT();
  const internal = analysis.seo.checks.find((c) => c.id === 'internal_links')?.status === 'good';
  const alts = missingAlt(v.bodyHtml ?? '');
  const items: Item[] = [
    { key: 'title', done: (v.title ?? '').trim().length >= 10, label: t('webBlogCanvas.ckTitle'), help: t('webBlogCanvas.ckTitleHelp'), fix: t('webBlogCanvas.write') },
    { key: 'cover', done: Boolean(v.coverMaterialId), label: t('webBlogCanvas.ckCover'), help: t('webBlogCanvas.ckCoverHelp'), fix: t('webBlogCanvas.add') },
    { key: 'summary', done: (v.excerpt ?? '').trim().length >= 50, label: t('webBlogCanvas.ckSummary'), help: t('webBlogCanvas.ckSummaryHelp'), fix: t('webBlogCanvas.write') },
    { key: 'keyphrase', done: Boolean(v.focusKeyphrase?.trim()), label: t('webBlogCanvas.ckKeyphrase'), help: t('webBlogCanvas.ckKeyphraseHelp'), fix: t('webBlogCanvas.choose') },
    { key: 'length', done: analysis.words >= 300, label: t('webBlogCanvas.ckLength', { n: analysis.words }), help: t('webBlogCanvas.ckLengthHelp'), fix: t('webBlogCanvas.getHelp') },
    { key: 'alt', done: alts === 0, label: alts ? t('webBlogCanvas.ckAltMissing', { n: alts }) : t('webBlogCanvas.ckAlt'), help: t('webBlogCanvas.ckAltHelp'), fix: t('webBlogCanvas.show') },
    { key: 'links', done: internal, label: t('webBlogCanvas.ckLinks'), help: t('webBlogCanvas.ckLinksHelp'), fix: t('webBlogCanvas.show') },
    { key: 'fillins', done: fillInsLeft === 0, blocker: true, label: fillInsLeft ? t('webBlogCanvas.ckFillIns', { n: fillInsLeft }) : t('webBlogCanvas.ckNoFillIns'), help: t('webBlogCanvas.ckFillInsHelp'), fix: t('webBlogCanvas.show') },
    { key: 'seo', done: analysis.seo.score >= 70, label: t('webBlogCanvas.ckSeo', { n: analysis.seo.score }), help: t('webBlogCanvas.ckSeoHelp'), fix: t('webBlogCanvas.improve') },
  ];
  const done = items.filter((i) => i.done).length;
  return (
    <Stack gap="md">
      <div>
        <Group justify="space-between" mb={6}>
          <Text fw={700}>{done === items.length ? t('webBlogCanvas.ready') : t('webBlogCanvas.readyCount', { n: done, of: items.length })}</Text>
          <Text size="xs" c="dimmed">
            {Math.round((done / items.length) * 100)}%
          </Text>
        </Group>
        <Progress value={(done / items.length) * 100} color={done === items.length ? 'teal' : 'blue'} size="sm" radius="xl" aria-label={t('webBlogCanvas.readyCount', { n: done, of: items.length })} />
      </div>
      <Stack gap={10}>
        {items.map((i) => (
          <Group key={i.key} justify="space-between" wrap="nowrap" align="flex-start" gap="xs">
            <Group gap={8} wrap="nowrap" align="flex-start" style={{ minWidth: 0 }}>
              <ThemeIcon size={20} radius="xl" variant="light" color={i.done ? 'teal' : i.blocker ? 'red' : 'orange'}>
                {i.done ? <IconCheck size={12} /> : i.blocker ? <IconX size={12} /> : <IconAlertTriangle size={12} />}
              </ThemeIcon>
              <div style={{ minWidth: 0 }}>
                <Text size="sm" fw={500}>
                  {i.label}
                </Text>
                {!i.done ? (
                  <Text size="xs" c="dimmed">
                    {i.help}
                  </Text>
                ) : null}
              </div>
            </Group>
            {!i.done ? (
              <Button size="compact-xs" variant="light" style={{ flexShrink: 0 }} onClick={() => onAction(i.key)}>
                {i.fix}
              </Button>
            ) : null}
          </Group>
        ))}
      </Stack>
      {editor ? (
        <>
          <Divider />
          <div id="vq-link-ideas">
            <Title order={6} mb={4}>
              {t('webBlogCanvas.linkIdeas')}
            </Title>
            <Text size="xs" c="dimmed" mb={8}>
              {t('webBlogCanvas.linkIdeasHelp')}
            </Text>
            <LinkSuggestions editor={editor} postId={v.id} />
          </div>
        </>
      ) : null}
      {published ? (
        <>
          <Divider />
          <div>
            <Title order={6} mb={4}>
              {t('webBlogCanvas.inbound')}
            </Title>
            <Text size="xs" c="dimmed" mb={8}>
              {t('webBlogCanvas.inboundHelp')}
            </Text>
            <InboundLinks postId={v.id} />
          </div>
        </>
      ) : null}
    </Stack>
  );
}
