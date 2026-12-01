'use client';

import React, { useEffect, useImperativeHandle, useState } from 'react';
import { Extension, type Editor, type Range } from '@tiptap/core';
import { ReactRenderer } from '@tiptap/react';
import Suggestion, { type SuggestionKeyDownProps, type SuggestionProps } from '@tiptap/suggestion';
import { Button, Group, Modal, MultiSelect, Paper, Select, Stack, Text, TextInput, UnstyledButton } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import {
  IconAlertTriangle,
  IconBrandWhatsapp,
  IconBrandYoutube,
  IconBulb,
  IconChecklist,
  IconH2,
  IconH3,
  IconH4,
  IconInfoCircle,
  IconLayoutGrid,
  IconList,
  IconListNumbers,
  IconMessageQuestion,
  IconPhoto,
  IconQuote,
  IconSeparator,
  IconShoppingBag,
  IconTable,
} from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { BlogService } from '@/services/blog.service';
import type { PhotoOption } from './PostEditor';

/** Blocks that need something picked first (a photo, a product, a video address). */
export type PickKind = 'photo' | 'gallery' | 'youtube' | 'product';

export type BlockItem = {
  key: string;
  icon: React.ComponentType<{ size?: number }>;
  /** Extra words the "/" search matches (English; the label is matched too). */
  words: string;
  run: (editor: Editor, pick: (kind: PickKind) => void) => void;
};

export const BLOCK_ITEMS: BlockItem[] = [
  { key: 'h2', icon: IconH2, words: 'heading title h2 ##', run: (e) => e.chain().focus().setHeading({ level: 2 }).run() },
  { key: 'h3', icon: IconH3, words: 'heading subheading h3 ###', run: (e) => e.chain().focus().setHeading({ level: 3 }).run() },
  { key: 'h4', icon: IconH4, words: 'heading h4', run: (e) => e.chain().focus().setHeading({ level: 4 }).run() },
  { key: 'bullets', icon: IconList, words: 'list bullet ul -', run: (e) => e.chain().focus().toggleBulletList().run() },
  { key: 'numbers', icon: IconListNumbers, words: 'list numbered ol 1.', run: (e) => e.chain().focus().toggleOrderedList().run() },
  { key: 'quote', icon: IconQuote, words: 'quote blockquote >', run: (e) => e.chain().focus().toggleBlockquote().run() },
  { key: 'tip', icon: IconBulb, words: 'tip callout box', run: (e) => e.chain().focus().insertCallout('tip').run() },
  { key: 'warning', icon: IconAlertTriangle, words: 'warning caution callout box', run: (e) => e.chain().focus().insertCallout('warning').run() },
  { key: 'note', icon: IconInfoCircle, words: 'note info callout box', run: (e) => e.chain().focus().insertCallout('note').run() },
  { key: 'takeaways', icon: IconChecklist, words: 'key takeaways summary tldr box', run: (e) => e.chain().focus().insertCallout('takeaways').run() },
  { key: 'faq', icon: IconMessageQuestion, words: 'faq questions answers', run: (e) => e.chain().focus().insertFaq().run() },
  { key: 'table', icon: IconTable, words: 'table grid compare', run: (e) => e.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run() },
  { key: 'photo', icon: IconPhoto, words: 'photo image picture', run: (_e, pick) => pick('photo') },
  { key: 'gallery', icon: IconLayoutGrid, words: 'gallery photos images grid', run: (_e, pick) => pick('gallery') },
  { key: 'youtube', icon: IconBrandYoutube, words: 'youtube video embed', run: (_e, pick) => pick('youtube') },
  { key: 'whatsapp', icon: IconBrandWhatsapp, words: 'whatsapp button cta chat', run: (e) => e.chain().focus().insertWaButton('Chat on WhatsApp').run() },
  { key: 'product', icon: IconShoppingBag, words: 'product price card catalogue', run: (_e, pick) => pick('product') },
  { key: 'divider', icon: IconSeparator, words: 'divider line hr ---', run: (e) => e.chain().focus().setHorizontalRule().run() },
];

type ListHandle = { onKeyDown: (p: SuggestionKeyDownProps) => boolean };
type ListProps = SuggestionProps<BlockItem> & { ref?: React.Ref<ListHandle> };

/** The "/" list: arrows to move, Enter to insert, Esc to close. */
function SlashList({ items, command, ref }: ListProps) {
  const { t } = useT();
  const [active, setActive] = useState(0);
  useEffect(() => setActive(0), [items]);
  useImperativeHandle(ref, () => ({
    onKeyDown: ({ event }) => {
      if (!items.length) return false;
      if (event.key === 'ArrowDown') {
        setActive((a) => (a + 1) % items.length);
        return true;
      }
      if (event.key === 'ArrowUp') {
        setActive((a) => (a - 1 + items.length) % items.length);
        return true;
      }
      if (event.key === 'Enter') {
        command(items[active]);
        return true;
      }
      return false;
    },
  }));
  if (!items.length) return null;
  return (
    <Paper shadow="md" withBorder p={4} w={240} mah={320} style={{ overflowY: 'auto' }} role="listbox" aria-label={t('webBlogEditor.insert')}>
      {items.map((item, i) => (
        <UnstyledButton
          key={item.key}
          role="option"
          aria-selected={i === active}
          onMouseEnter={() => setActive(i)}
          onMouseDown={(e) => {
            e.preventDefault();
            command(item);
          }}
          w="100%"
          px={8}
          py={6}
          style={{ borderRadius: 6, background: i === active ? 'var(--mantine-color-default-hover)' : undefined }}
        >
          <Group gap={8} wrap="nowrap">
            <item.icon size={16} />
            <Text size="sm">{t(`webBlogEditor.b.${item.key}` as 'webBlogEditor.b.h2')}</Text>
          </Group>
        </UnstyledButton>
      ))}
    </Paper>
  );
}

/** Typing "/" opens the block list (searched by English words); `pick` opens the picker a block needs. */
export function slashCommand(pick: (kind: PickKind) => void) {
  return Extension.create({
    name: 'slashCommand',
    addProseMirrorPlugins() {
      return [
        Suggestion<BlockItem>({
          editor: this.editor,
          char: '/',
          allowSpaces: false,
          items: ({ query }) => {
            const q = query.toLowerCase();
            return BLOCK_ITEMS.filter((i) => !q || `${i.key} ${i.words}`.toLowerCase().includes(q)).slice(0, 12);
          },
          command: ({ editor, range, props }: { editor: Editor; range: Range; props: BlockItem }) => {
            editor.chain().focus().deleteRange(range).run();
            props.run(editor, pick);
          },
          render: () => {
            let renderer: ReactRenderer<ListHandle, ListProps> | null = null;
            const place = (rect: DOMRect | null | undefined) => {
              const el = renderer?.element as HTMLElement | undefined;
              if (!el || !rect) return;
              el.style.position = 'fixed';
              el.style.zIndex = '400';
              el.style.left = `${rect.left}px`;
              // Below the line, or above it near the bottom of the window.
              el.style.top = rect.bottom + 330 > window.innerHeight ? `${Math.max(8, rect.top - 330)}px` : `${rect.bottom + 6}px`;
            };
            return {
              onStart: (props) => {
                renderer = new ReactRenderer(SlashList, { props, editor: props.editor });
                document.body.appendChild(renderer.element);
                place(props.clientRect?.());
              },
              onUpdate: (props) => {
                renderer?.updateProps(props);
                place(props.clientRect?.());
              },
              onKeyDown: (props) => {
                if (props.event.key === 'Escape') {
                  renderer?.destroy();
                  renderer?.element.remove();
                  renderer = null;
                  return true;
                }
                return renderer?.ref?.onKeyDown(props) ?? false;
              },
              onExit: () => {
                renderer?.destroy();
                renderer?.element.remove();
                renderer = null;
              },
            };
          },
        }),
      ];
    },
  });
}

/** Asks for what a block needs, then inserts it at the cursor. */
export function BlockPicker({
  editor,
  kind,
  photos,
  onClose,
}: {
  editor: Editor;
  kind: PickKind | null;
  photos: PhotoOption[];
  onClose: () => void;
}) {
  const { t } = useT();
  const [value, setValue] = useState<string | null>(null);
  const [many, setMany] = useState<string[]>([]);
  const [url, setUrl] = useState('');
  const { data: products = [] } = useQuery({
    queryKey: ['blog-product-choices'],
    queryFn: () => BlogService.productChoices(),
    enabled: kind === 'product',
  });
  useEffect(() => {
    setValue(null);
    setMany([]);
    setUrl('');
  }, [kind]);
  const urlOk = /^https?:\/\/(www\.|m\.)?(youtube\.com|youtu\.be)\//i.test(url.trim());

  const insert = () => {
    const chain = editor.chain().focus();
    if (kind === 'photo') {
      const p = photos.find((x) => x.value === value);
      if (p) chain.insertContent({ type: 'image', attrs: { src: p.url, alt: p.label, materialId: p.value } }).run();
    } else if (kind === 'gallery') {
      const images = many
        .map((id) => photos.find((x) => x.value === id))
        .filter((p): p is PhotoOption => Boolean(p))
        .map((p) => ({ src: p.url, alt: p.label, materialId: p.value }));
      if (images.length >= 2) chain.insertGallery(images).run();
    } else if (kind === 'youtube') {
      if (urlOk) chain.setYoutubeVideo({ src: url.trim() }).run();
    } else if (kind === 'product') {
      const p = products.find((x) => x.id === value);
      if (p) chain.insertProductCard(p).run();
    }
    onClose();
  };
  const ready =
    kind === 'gallery' ? many.length >= 2 : kind === 'youtube' ? urlOk : Boolean(value);

  return (
    <Modal opened={!!kind} onClose={onClose} title={kind ? t(`webBlogEditor.b.${kind}`) : ''} size="md">
      <Stack gap="sm">
        {kind === 'photo' ? (
          <Select
            label={t('webBlog.photoFromLibrary')}
            placeholder={photos.length ? t('webBlog.photoPick') : t('webBlog.photoNone')}
            data={photos.map((p) => ({ value: p.value, label: p.label }))}
            value={value}
            onChange={setValue}
            searchable
            data-autofocus
          />
        ) : null}
        {kind === 'gallery' ? (
          <MultiSelect
            label={t('webBlogEditor.galleryPhotos')}
            description={t('webBlogEditor.galleryHelp')}
            data={photos.map((p) => ({ value: p.value, label: p.label }))}
            value={many}
            onChange={setMany}
            maxValues={9}
            searchable
            data-autofocus
          />
        ) : null}
        {kind === 'youtube' ? (
          <TextInput
            label={t('webBlogEditor.youtubeUrl')}
            description={t('webBlogEditor.youtubeHelp')}
            placeholder="https://www.youtube.com/watch?v=…"
            value={url}
            onChange={(e) => setUrl(e.currentTarget.value)}
            error={url.trim() && !urlOk ? t('webBlogEditor.youtubeBad') : undefined}
            data-autofocus
          />
        ) : null}
        {kind === 'product' ? (
          <Select
            label={t('webBlogEditor.productPick')}
            description={t('webBlogEditor.productHelp')}
            placeholder={products.length ? undefined : t('webBlogEditor.noProducts')}
            data={products.map((p) => ({ value: p.id, label: p.name }))}
            value={value}
            onChange={setValue}
            searchable
            data-autofocus
          />
        ) : null}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            {t('webBlogEditor.cancel')}
          </Button>
          <Button disabled={!ready} onClick={insert}>
            {t('webBlogEditor.insertIt')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
