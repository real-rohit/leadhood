'use client';

import React, { useEffect, useMemo, useState } from 'react';
import type { Editor } from '@tiptap/react';
import { useEditorState } from '@tiptap/react';
import { BubbleMenu } from '@tiptap/react/menus';
import { useQuery } from '@tanstack/react-query';
import { ActionIcon, Badge, Button, Checkbox, Divider, Group, Menu, Paper, Popover, ScrollArea, Stack, Text, TextInput, Tooltip, UnstyledButton } from '@mantine/core';
import {
  IconBlockquote,
  IconBold,
  IconBox,
  IconChevronDown,
  IconHighlight,
  IconItalic,
  IconLink,
  IconLinkOff,
  IconMessageQuestion,
  IconQuote,
  IconSparkles,
  IconStrikethrough,
  IconUnderline,
} from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import { useT } from '@/i18n/app';
import { BlogService, type AssistAction } from '@/services/blog.service';
import { rankTargets } from '@/lib/blog-links';
import { CALLOUT_KINDS, type CalloutKind } from './blog-blocks';
import editorStyles from './post-editor.module.css';

export type Selection = { from: number; to: number; text: string };
export type AssistRun = (action: AssistAction, selection: Selection, instruction?: string) => void;

const REWRITE: AssistAction[] = ['simpler', 'shorter', 'longer', 'friendlier', 'grammar', 'list', 'continue'];
const TRANSLATE: AssistAction[] = ['translate_english', 'translate_hindi', 'translate_hinglish'];

/**
 * G11.2: the link box. Your own pages, posts and products that match the selected words come
 * first; then any address, with the new-tab / nofollow / sponsored switches for other sites.
 */
export function LinkPicker({ editor, postId, onDone }: { editor: Editor; postId?: string; onDone: () => void }) {
  const { t } = useT();
  const current = editor.getAttributes('link') as { href?: string; target?: string | null; rel?: string | null };
  const [href, setHref] = useState(current.href ?? '');
  const [query, setQuery] = useState('');
  const [newTab, setNewTab] = useState(current.target === '_blank');
  const [nofollow, setNofollow] = useState(/nofollow/.test(current.rel ?? ''));
  const [sponsored, setSponsored] = useState(/sponsored/.test(current.rel ?? ''));
  const { data: targets = [] } = useQuery({ queryKey: ['blog-link-targets', postId], queryFn: () => BlogService.linkTargets(postId) });
  const { from, to } = editor.state.selection;
  const selected = editor.state.doc.textBetween(from, to, ' ');
  const best = useMemo(() => rankTargets(targets, query || selected).slice(0, 5), [targets, query, selected]);
  const found = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? targets.filter((x) => x.title.toLowerCase().includes(q) && !best.some((b) => b.path === x.path && b.title === x.title)).slice(0, 6) : [];
  }, [targets, query, best]);
  const value = href.trim();
  const outside = Boolean(value) && !/^[/#]/.test(value);
  const kindLabel = { page: t('webBlogEditor.linkPage'), post: t('webBlogEditor.linkPost'), product: t('webBlogEditor.linkProduct') };

  const apply = (to = value) => {
    const chain = editor.chain().focus().extendMarkRange('link');
    if (!to) chain.unsetLink().run();
    else if (/^[/#]/.test(to)) chain.setLink({ href: to, target: null, rel: null }).run();
    else {
      const url = /^(https?:|mailto:|tel:)/.test(to) ? to : `https://${to}`;
      const rel = [nofollow && 'nofollow', sponsored && 'sponsored', newTab && 'noopener noreferrer'].filter(Boolean).join(' ');
      chain.setLink({ href: url, target: newTab ? '_blank' : null, rel: rel || null }).run();
    }
    onDone();
  };

  const row = (x: { kind: 'page' | 'post' | 'product'; title: string; path: string }, tag?: string) => (
    <UnstyledButton
      key={`${x.kind}${x.path}${x.title}`}
      onClick={() => apply(x.path)}
      px={8}
      py={6}
      w="100%"
      style={{ borderRadius: 6 }}
      className={editorStyles.linkRow}
    >
      <Group gap={6} wrap="nowrap" justify="space-between">
        <Text size="sm" truncate>
          {x.title}
        </Text>
        <Badge size="xs" variant="light" color={tag ? 'teal' : 'gray'} tt="none">
          {tag ?? kindLabel[x.kind]}
        </Badge>
      </Group>
    </UnstyledButton>
  );

  return (
    <Stack gap={8} w={320}>
      <TextInput
        size="xs"
        placeholder={t('webBlogCanvas.linkSearch')}
        value={query}
        onChange={(e) => setQuery(e.currentTarget.value)}
        data-autofocus
        aria-label={t('webBlogCanvas.linkSearch')}
      />
      {best.length || found.length ? (
        <ScrollArea.Autosize mah={220}>
          <Stack gap={0}>
            {best.length ? (
              <Text size="xs" c="dimmed" px={8}>
                {t('webBlogCanvas.linkBest')}
              </Text>
            ) : null}
            {best.map((x) => row(x, kindLabel[x.kind]))}
            {found.map((x) => row(x))}
          </Stack>
        </ScrollArea.Autosize>
      ) : (
        <Text size="xs" c="dimmed">
          {targets.length ? t('webBlogCanvas.linkNoMatch') : t('webBlogEditor.linkOwnNone')}
        </Text>
      )}
      <Divider label={t('webBlogCanvas.linkOrAddress')} labelPosition="center" />
      <Group gap="xs" wrap="nowrap" align="flex-end">
        <TextInput
          size="xs"
          style={{ flex: 1 }}
          aria-label={t('webBlog.linkAddress')}
          placeholder="https://…"
          value={href}
          onChange={(e) => setHref(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              apply();
            }
          }}
        />
        <Button size="xs" onClick={() => apply()} disabled={!value}>
          {t('webBlog.linkApply')}
        </Button>
      </Group>
      {outside ? (
        <Group gap="md">
          <Checkbox size="xs" label={t('webBlogEditor.linkNewTab')} checked={newTab} onChange={(e) => setNewTab(e.currentTarget.checked)} />
          <Tooltip label={t('webBlogEditor.linkNofollowHelp')} multiline w={220}>
            <Checkbox size="xs" label={t('webBlogEditor.linkNofollow')} checked={nofollow} onChange={(e) => setNofollow(e.currentTarget.checked)} />
          </Tooltip>
          <Tooltip label={t('webBlogEditor.linkSponsoredHelp')} multiline w={220}>
            <Checkbox size="xs" label={t('webBlogEditor.linkSponsored')} checked={sponsored} onChange={(e) => setSponsored(e.currentTarget.checked)} />
          </Tooltip>
        </Group>
      ) : null}
      {current.href ? (
        <Button size="xs" variant="subtle" color="red" leftSection={<IconLinkOff size={14} />} onClick={() => apply('')}>
          {t('webBlog.linkRemove')}
        </Button>
      ) : null}
    </Stack>
  );
}

function SourceForm({ editor, onDone }: { editor: Editor; onDone: () => void }) {
  const { t } = useT();
  const [url, setUrl] = useState('');
  const [title, setTitle] = useState('');
  const ok = /^https?:\/\/[^\s.]+\.[^\s]+$/i.test(url.trim());
  return (
    <Stack gap={8} w={300}>
      <Text size="xs" c="dimmed">
        {t('webBlogCanvas.sourceHelp')}
      </Text>
      <TextInput size="xs" label={t('webBlogCanvas.sourceUrl')} placeholder="https://…" value={url} onChange={(e) => setUrl(e.currentTarget.value)} data-autofocus />
      <TextInput size="xs" label={t('webBlogCanvas.sourceTitle')} placeholder={t('webBlogCanvas.sourceTitleHint')} maxLength={120} value={title} onChange={(e) => setTitle(e.currentTarget.value)} />
      <Button
        size="xs"
        disabled={!ok}
        onClick={() => {
          editor.chain().focus().insertSource({ url: url.trim(), title: title.trim() }).run();
          onDone();
        }}
      >
        {t('webBlogCanvas.sourceAdd')}
      </Button>
    </Stack>
  );
}

function AskAi({ onRun }: { onRun: (instruction: string) => void }) {
  const { t } = useT();
  const [text, setText] = useState('');
  return (
    <Stack gap={8} w={300}>
      <TextInput
        size="xs"
        label={t('webBlogCanvas.aiAsk')}
        placeholder={t('webBlogCanvas.aiAskHint')}
        maxLength={300}
        value={text}
        onChange={(e) => setText(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && text.trim()) {
            e.preventDefault();
            onRun(text.trim());
          }
        }}
        data-autofocus
      />
      <Button size="xs" leftSection={<IconSparkles size={14} />} disabled={!text.trim()} onClick={() => onRun(text.trim())}>
        {t('webBlogCanvas.aiAskRun')}
      </Button>
    </Stack>
  );
}

function Btn({ label, active, onClick, children }: { label: string; active?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <Tooltip label={label} withinPortal>
      <ActionIcon size="md" variant={active ? 'light' : 'subtle'} color={active ? undefined : 'gray'} aria-label={label} aria-pressed={active} onClick={onClick}>
        {children}
      </ActionIcon>
    </Tooltip>
  );
}

type Panel = 'link' | 'source' | 'ai' | null;

/**
 * G11.2: the toolbar on selected text — formatting, a link to your own pages (best matches first),
 * turn into a heading/quote/list, put in a box, add a source, add to the FAQ, and AI.
 */
export function SelectionToolbar({
  editor,
  postId,
  onAssist,
  linkSignal,
}: {
  editor: Editor;
  postId?: string;
  onAssist?: AssistRun;
  /** Changes when Ctrl/⌘+K is pressed: opens the link box. */
  linkSignal: number;
}) {
  const { t } = useT();
  const [panel, setPanel] = useState<Panel>(null);
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive('bold'),
      italic: e.isActive('italic'),
      underline: e.isActive('underline'),
      strike: e.isActive('strike'),
      highlight: e.isActive('highlight'),
      link: e.isActive('link'),
    }),
  });
  useEffect(() => {
    if (linkSignal && !editor.state.selection.empty) setPanel('link');
  }, [linkSignal, editor]);
  const selection = (): Selection => {
    const { from, to } = editor.state.selection;
    return { from, to, text: editor.state.doc.textBetween(from, to, '\n') };
  };
  const c = () => editor.chain().focus();
  const addToFaq = () => {
    const text = selection().text.trim();
    const [first, ...rest] = text.split(/\n+|(?<=\?)\s+/);
    const q = first.trim();
    const a = rest.join(' ').trim();
    const escape = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const item = `<div data-faq-item=""><h3 data-faq-question="">${escape(q)}</h3><div data-faq-answer=""><p>${escape(a)}</p></div></div>`;
    let faqEnd: number | null = null;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'faqBlock') faqEnd = pos + node.nodeSize - 1;
      return true;
    });
    if (faqEnd !== null) editor.chain().insertContentAt(faqEnd, item).run();
    else editor.chain().insertContentAt(editor.state.doc.content.size, `<h2>Frequently asked questions</h2><section data-faq="">${item}</section>`).run();
    notifications.show({ color: 'green', message: t(a ? 'webBlogCanvas.faqAdded' : 'webBlogCanvas.faqAddedNoAnswer') });
  };

  return (
    <BubbleMenu
      editor={editor}
      options={{ placement: 'bottom-start', offset: 8, flip: false, shift: { padding: 8 } }}
      // On the page itself, so it shows above the side panel and the sticky bars.
      appendTo={() => document.body}
      style={{ zIndex: 200 }}
      shouldShow={({ editor: e, from, to }) =>
        from !== to && !e.isActive('image') && !e.isActive('productCard') && !e.isActive('gallery') && e.state.doc.textBetween(from, to, ' ').trim().length > 0
      }
    >
      <Paper shadow="md" withBorder radius="md" p={4} onMouseDown={(e) => e.target === e.currentTarget && e.preventDefault()}>
        <Group gap={2} wrap="nowrap">
          <Btn label={t('webBlog.toolBold')} active={s.bold} onClick={() => c().toggleBold().run()}>
            <IconBold size={16} />
          </Btn>
          <Btn label={t('webBlog.toolItalic')} active={s.italic} onClick={() => c().toggleItalic().run()}>
            <IconItalic size={16} />
          </Btn>
          <Btn label={t('webBlogCanvas.underline')} active={s.underline} onClick={() => c().toggleUnderline().run()}>
            <IconUnderline size={16} />
          </Btn>
          <Btn label={t('webBlogCanvas.strike')} active={s.strike} onClick={() => c().toggleStrike().run()}>
            <IconStrikethrough size={16} />
          </Btn>
          <Btn label={t('webBlogCanvas.highlight')} active={s.highlight} onClick={() => c().toggleHighlight().run()}>
            <IconHighlight size={16} />
          </Btn>
          <Divider orientation="vertical" mx={2} />
          <Popover opened={panel === 'link'} onChange={(o) => setPanel(o ? 'link' : null)} position="bottom-start" withinPortal={false} trapFocus shadow="md">
            <Popover.Target>
              <Button size="compact-sm" variant={s.link ? 'light' : 'subtle'} color={s.link ? undefined : 'gray'} leftSection={<IconLink size={14} />} onClick={() => setPanel(panel === 'link' ? null : 'link')}>
                {t('webBlogCanvas.link')}
              </Button>
            </Popover.Target>
            <Popover.Dropdown>{panel === 'link' ? <LinkPicker editor={editor} postId={postId} onDone={() => setPanel(null)} /> : null}</Popover.Dropdown>
          </Popover>
          <Menu shadow="md" position="bottom-start" withinPortal>
            <Menu.Target>
              <Button size="compact-sm" variant="subtle" color="gray" rightSection={<IconChevronDown size={12} />}>
                {t('webBlogCanvas.turnInto')}
              </Button>
            </Menu.Target>
            <Menu.Dropdown>
              <Menu.Item onClick={() => c().setParagraph().run()}>{t('webBlogCanvas.text')}</Menu.Item>
              <Menu.Item onClick={() => c().setHeading({ level: 2 }).run()}>{t('webBlogEditor.b.h2')}</Menu.Item>
              <Menu.Item onClick={() => c().setHeading({ level: 3 }).run()}>{t('webBlogEditor.b.h3')}</Menu.Item>
              <Menu.Item onClick={() => c().setHeading({ level: 4 }).run()}>{t('webBlogEditor.b.h4')}</Menu.Item>
              <Menu.Item leftSection={<IconQuote size={14} />} onClick={() => c().toggleBlockquote().run()}>
                {t('webBlogEditor.b.quote')}
              </Menu.Item>
              <Menu.Item onClick={() => c().toggleBulletList().run()}>{t('webBlogEditor.b.bullets')}</Menu.Item>
              <Menu.Item onClick={() => c().toggleOrderedList().run()}>{t('webBlogEditor.b.numbers')}</Menu.Item>
              <Menu.Divider />
              <Menu.Label>{t('webBlogCanvas.putInBox')}</Menu.Label>
              {CALLOUT_KINDS.map((k: CalloutKind) => (
                <Menu.Item key={k} leftSection={<IconBox size={14} />} onClick={() => c().wrapIn('callout', { kind: k }).run()}>
                  {t(`webBlogEditor.b.${k}`)}
                </Menu.Item>
              ))}
            </Menu.Dropdown>
          </Menu>
          <Popover opened={panel === 'source'} onChange={(o) => setPanel(o ? 'source' : null)} position="bottom-start" withinPortal={false} trapFocus shadow="md">
            <Popover.Target>
              <Btn label={t('webBlogCanvas.source')} onClick={() => setPanel(panel === 'source' ? null : 'source')}>
                <IconBlockquote size={16} />
              </Btn>
            </Popover.Target>
            <Popover.Dropdown>{panel === 'source' ? <SourceForm editor={editor} onDone={() => setPanel(null)} /> : null}</Popover.Dropdown>
          </Popover>
          <Btn label={t('webBlogCanvas.addToFaq')} onClick={addToFaq}>
            <IconMessageQuestion size={16} />
          </Btn>
          {onAssist ? (
            <>
              <Divider orientation="vertical" mx={2} />
              <Popover opened={panel === 'ai'} onChange={(o) => setPanel(o ? 'ai' : null)} position="bottom-end" withinPortal={false} trapFocus shadow="md">
                <Popover.Target>
                  <span>
                    <Menu shadow="md" width={240} position="bottom-end" withinPortal>
                      <Menu.Target>
                        <Button size="compact-sm" variant="light" leftSection={<IconSparkles size={14} />} rightSection={<IconChevronDown size={12} />}>
                          {t('webBlogAssist.ai')}
                        </Button>
                      </Menu.Target>
                      <Menu.Dropdown>
                        <Menu.Item leftSection={<IconSparkles size={14} />} onClick={() => setPanel('ai')}>
                          {t('webBlogCanvas.aiAsk')}
                        </Menu.Item>
                        <Menu.Divider />
                        {REWRITE.map((a) => (
                          <Menu.Item key={a} onClick={() => onAssist(a, selection())}>
                            {t(`webBlogAssist.a.${a}`)}
                          </Menu.Item>
                        ))}
                        <Menu.Divider />
                        {TRANSLATE.map((a) => (
                          <Menu.Item key={a} onClick={() => onAssist(a, selection())}>
                            {t(`webBlogAssist.a.${a}`)}
                          </Menu.Item>
                        ))}
                      </Menu.Dropdown>
                    </Menu>
                  </span>
                </Popover.Target>
                <Popover.Dropdown>
                  {panel === 'ai' ? (
                    <AskAi
                      onRun={(instruction) => {
                        setPanel(null);
                        onAssist('custom', selection(), instruction);
                      }}
                    />
                  ) : null}
                </Popover.Dropdown>
              </Popover>
            </>
          ) : null}
        </Group>
      </Paper>
    </BubbleMenu>
  );
}
