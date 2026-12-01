'use client';

import React, { useState } from 'react';
import type { Editor } from '@tiptap/react';
import { Alert, Badge, Button, Card, CopyButton, Group, List, Loader, Modal, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconAlertTriangle, IconLink } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { BlogService, type AssistAction, type AssistResult, type LinkSuggestion } from '@/services/blog.service';

export type AssistContext = {
  postId: string;
  title: string;
  /** The post as plain text. */
  body: string;
  focusKeyphrase: string;
  language: 'English' | 'Hindi' | 'Hinglish';
};

type Selection = { from: number; to: number; text: string };

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Where a result goes: replace the selection, below it, at the start, at the end, or a field. */
type Place = 'replace' | 'below' | 'start' | 'end';
const PLACES: Partial<Record<AssistAction, Place[]>> = {
  outline: ['end'],
  intro: ['start'],
  conclusion: ['end'],
  faq: ['end'],
  tldr: ['start', 'end'],
};

/**
 * G10.4: runs a writing-assistant action and shows the result before anything changes, with the
 * numbers and stock phrases to check and buttons to put it in the post (or in a field).
 */
export function useBlogAssist({
  editor,
  context,
  onUseOption,
}: {
  editor: Editor | null;
  context: () => AssistContext;
  /** Keyphrase / SEO title / meta options go into these fields. */
  onUseOption: (action: AssistAction, value: string) => void;
}) {
  const { t } = useT();
  const [running, setRunning] = useState<AssistAction | null>(null);
  const [result, setResult] = useState<AssistResult | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [links, setLinks] = useState<LinkSuggestion[] | null>(null);

  const run = async (action: AssistAction, sel?: Selection | null, instruction?: string) => {
    const ctx = context();
    setSelection(sel ?? null);
    setRunning(action);
    try {
      const r = await BlogService.assist({
        action,
        ...(sel ? { text: sel.text } : {}),
        title: ctx.title,
        body: ctx.body,
        focusKeyphrase: ctx.focusKeyphrase || undefined,
        language: ctx.language,
        ...(instruction ? { instruction } : {}),
      });
      setResult(r);
    } catch (err) {
      notifications.show({ color: 'red', message: (err as Error).message });
    } finally {
      setRunning(null);
    }
  };

  const openLinks = async () => {
    const ctx = context();
    if (editor) {
      const { from, to } = editor.state.selection;
      setSelection(from !== to ? { from, to, text: editor.state.doc.textBetween(from, to, ' ') } : null);
    }
    try {
      setLinks(await BlogService.linkSuggestions(ctx.postId, `${ctx.title} ${ctx.body}`));
    } catch (err) {
      notifications.show({ color: 'red', message: (err as Error).message });
    }
  };

  const htmlOf = (r: AssistResult): string => {
    switch (r.action) {
      case 'outline':
        return (r.items ?? []).map((h) => `<h2>${esc(h)}</h2><p></p>`).join('');
      case 'faq':
        return `<h2>${esc(t('webBlogAssist.faqHeading'))}</h2>${(r.faq ?? []).map((f) => `<h3>${esc(f.q)}</h3><p>${esc(f.a)}</p>`).join('')}`;
      case 'tldr':
        return `<p><strong>${esc(t('webBlogAssist.tldrHeading'))}</strong></p><ul>${(r.items ?? []).map((i) => `<li>${esc(i)}</li>`).join('')}</ul>`;
      case 'list':
        return `<ul>${(r.items ?? []).map((i) => `<li>${esc(i)}</li>`).join('')}</ul>`;
      default:
        return (r.paragraphs ?? []).map((p) => `<p>${esc(p)}</p>`).join('');
    }
  };

  const insert = (place: Place) => {
    if (!editor || !result) return;
    const html = htmlOf(result);
    const chain = editor.chain().focus();
    // G11.2: a one-paragraph answer for words inside one paragraph replaces them in the line.
    const doc = editor.state.doc;
    const inLine =
      selection &&
      result.shape === 'paragraphs' &&
      (result.paragraphs ?? []).length === 1 &&
      doc.resolve(selection.from).parent === doc.resolve(Math.min(selection.to, doc.content.size)).parent;
    if (place === 'replace' && selection && inLine) chain.insertContentAt({ from: selection.from, to: selection.to }, result.paragraphs![0]).run();
    else if (place === 'replace' && selection) chain.insertContentAt({ from: selection.from, to: selection.to }, html).run();
    else if (place === 'below' && selection) {
      const $to = editor.state.doc.resolve(Math.min(selection.to, editor.state.doc.content.size));
      chain.insertContentAt($to.depth > 0 ? $to.after(1) : $to.pos, html).run();
    } else if (place === 'start') chain.insertContentAt(0, html).run();
    else chain.insertContentAt(editor.state.doc.content.size, html).run();
    setResult(null);
  };

  const linkTo = (s: LinkSuggestion) => {
    if (!editor) return;
    if (selection) editor.chain().focus().setTextSelection({ from: selection.from, to: selection.to }).setLink({ href: s.path }).run();
    else editor.chain().focus().insertContentAt(editor.state.doc.content.size, `<p><a href="${esc(s.path)}">${esc(s.title)}</a></p>`).run();
    setLinks(null);
  };

  const places: Place[] = result
    ? result.shape === 'options'
      ? []
      : selection
        ? ['replace', 'below']
        : (PLACES[result.action] ?? ['end'])
    : [];
  const plain = result ? htmlOf(result).replace(/<\/(p|h2|h3|li)>/g, '\n').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').trim() : '';

  const modal = (
    <>
      <Modal opened={!!result} onClose={() => setResult(null)} title={result ? t(`webBlogAssist.a.${result.action}`) : ''} size="lg">
        {result ? (
          <Stack gap="sm">
            {result.checkNumbers.length ? (
              <Alert color="orange" variant="light" icon={<IconAlertTriangle size={16} />}>
                {t('webBlogAssist.checkNumbers', { list: result.checkNumbers.join(', ') })}
              </Alert>
            ) : null}
            {result.stockPhrases.length ? (
              <Alert color="orange" variant="light" icon={<IconAlertTriangle size={16} />}>
                {t('webBlogAssist.stock', { list: result.stockPhrases.join(', ') })}
              </Alert>
            ) : null}
            {result.shape === 'options' ? (
              <Stack gap={6}>
                {(result.options ?? []).map((o) => (
                  <Card key={o} withBorder radius="sm" p="xs">
                    <Group justify="space-between" wrap="nowrap" gap="sm">
                      <Text size="sm">{o}</Text>
                      <Button
                        size="xs"
                        variant="light"
                        onClick={() => {
                          onUseOption(result.action, o);
                          setResult(null);
                        }}
                      >
                        {t('webBlogAssist.use')}
                      </Button>
                    </Group>
                  </Card>
                ))}
              </Stack>
            ) : (
              <Card withBorder radius="sm" p="sm" style={{ maxHeight: 420, overflow: 'auto' }}>
                <div dangerouslySetInnerHTML={{ __html: htmlOf(result) }} />
              </Card>
            )}
            <Group justify="space-between">
              <Text size="xs" c="dimmed">
                {t('webBlogAssist.usage', result.usage)}
              </Text>
              <Group gap="xs">
                {result.shape !== 'options' ? (
                  <CopyButton value={plain}>
                    {({ copied, copy }) => (
                      <Button size="xs" variant="subtle" onClick={copy}>
                        {copied ? '✓' : t('webBlogAssist.copy')}
                      </Button>
                    )}
                  </CopyButton>
                ) : null}
                {places.map((p) => (
                  <Button key={p} size="xs" variant={p === places[0] ? 'filled' : 'light'} onClick={() => insert(p)}>
                    {t(
                      p === 'replace'
                        ? 'webBlogAssist.replace'
                        : p === 'below'
                          ? 'webBlogAssist.insertBelow'
                          : p === 'start'
                            ? 'webBlogAssist.insertStart'
                            : 'webBlogAssist.insertEnd',
                    )}
                  </Button>
                ))}
              </Group>
            </Group>
          </Stack>
        ) : null}
      </Modal>
      <Modal opened={!!links} onClose={() => setLinks(null)} title={t('webBlogAssist.links')}>
        <Text size="xs" c="dimmed" mb="sm">
          {t('webBlogAssist.linksHelp')}
        </Text>
        {links && !links.length ? <Text size="sm">{t('webBlogAssist.noLinks')}</Text> : null}
        <List spacing="xs" listStyleType="none">
          {(links ?? []).map((l) => (
            <List.Item key={l.path}>
              <Group justify="space-between" wrap="nowrap" gap="sm">
                <div style={{ minWidth: 0 }}>
                  <Group gap={6}>
                    <Text size="sm" fw={600} truncate>
                      {l.title}
                    </Text>
                    {l.cornerstone ? (
                      <Badge size="xs" variant="light">
                        {t('webBlogAssist.cornerstone')}
                      </Badge>
                    ) : null}
                  </Group>
                  <Text size="xs" c="dimmed">
                    {l.path}
                  </Text>
                </div>
                <Button size="xs" variant="light" leftSection={<IconLink size={14} />} onClick={() => linkTo(l)}>
                  {selection ? t('webBlogAssist.linkSelected') : t('webBlogAssist.addLink')}
                </Button>
              </Group>
            </List.Item>
          ))}
        </List>
      </Modal>
      {running ? (
        <Group gap={6} style={{ position: 'fixed', bottom: 20, left: '50%', transform: 'translateX(-50%)', zIndex: 300 }}>
          <Badge size="lg" variant="filled" leftSection={<Loader size={12} color="white" />}>
            {t('webBlogAssist.working')}
          </Badge>
        </Group>
      ) : null}
    </>
  );

  return { run, openLinks, running, modal };
}
