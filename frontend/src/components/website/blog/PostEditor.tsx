'use client';

import React, { useEffect, useRef, useState } from 'react';
import { EditorContent, useEditor, useEditorState, type Editor } from '@tiptap/react';
import { FloatingMenu } from '@tiptap/react/menus';
import Highlight from '@tiptap/extension-highlight';
import StarterKit from '@tiptap/starter-kit';
import { TableKit } from '@tiptap/extension-table';
import Youtube from '@tiptap/extension-youtube';
import { Placeholder } from '@tiptap/extensions';
import {
  ActionIcon,
  Button,
  FileButton,
  Group,
  Menu,
  Popover,
  SegmentedControl,
  Select,
  Stack,
  Text,
  TextInput,
  Textarea,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  IconArrowBackUp,
  IconArrowForwardUp,
  IconLink,
  IconPhoto,
  IconPlus,
  IconSparkles,
  IconTrash,
  IconUpload,
} from '@tabler/icons-react';
import { LinkPicker, SelectionToolbar, type AssistRun } from './SelectionToolbar';
import { cleanPastedHtml } from '@/lib/blog-paste';
import { BLOG_BLOCKS, CALLOUT_KINDS, type CalloutKind } from './blog-blocks';
import { BLOCK_ITEMS, BlockPicker, slashCommand, type PickKind } from './BlockMenu';
import { useT } from '@/i18n/app';
import classes from './post-editor.module.css';
import { BlogImage, PHOTO_TYPES, uploadPhoto, type PhotoAlign, type PhotoSize } from './blog-image';

export type PhotoOption = { value: string; label: string; url: string };

type Props = {
  /** The editor's saved document, else HTML (e.g. from an AI draft). */
  initialJson: Record<string, unknown> | null;
  initialHtml: string;
  photos: PhotoOption[];
  onChange: (value: { html: string; json: Record<string, unknown> }) => void;
  /** A photo was uploaded into the library (so lists can refresh). */
  onPhotoUploaded?: () => void;
  /** G10.4: the editor, for the writing assistant on the page. */
  onReady?: (editor: Editor) => void;
  /** G10.4 / G11.2: an AI action on the selected text (custom: with the owner's instruction). */
  onAssist?: AssistRun;
  /** G11.1: more buttons for the toolbar (the page's "Write with AI" menu). */
  toolbarExtra?: React.ReactNode;
  /** G10.4: alt text written from a library photo. */
  onAltText?: (materialId: string) => Promise<string | null>;
  /** G10.3: the post being edited (its own address is left out of the link list). */
  postId?: string;
};

/** Uploads photos to the library and puts them in the text where the cursor (or drop) is. */
function useInsertUploads(onPhotoUploaded?: () => void) {
  const { t } = useT();
  return async (editor: Editor, files: File[], pos?: number) => {
    for (const file of files.filter((f) => PHOTO_TYPES.includes(f.type))) {
      const id = notifications.show({ loading: true, autoClose: false, message: t('webBlogPhoto.uploading', { name: file.name }) });
      try {
        const m = await uploadPhoto(file);
        const node = { type: 'image', attrs: { src: m.url, alt: m.name, materialId: m.id } };
        if (pos !== undefined) editor.chain().focus().insertContentAt(pos, node).run();
        else editor.chain().focus().insertContent(node).run();
        notifications.update({ id, loading: false, autoClose: 2500, color: 'green', message: t('webBlogPhoto.uploaded') });
        onPhotoUploaded?.();
      } catch (err) {
        notifications.update({ id, loading: false, autoClose: 6000, color: 'red', message: (err as Error).message });
      }
    }
  };
}

function ToolButton({ label, active, onClick, children }: { label: string; active?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <Tooltip label={label}>
      <ActionIcon variant={active ? 'filled' : 'subtle'} aria-label={label} aria-pressed={active} onClick={onClick}>
        {children}
      </ActionIcon>
    </Tooltip>
  );
}

/** G10.3: every block, also reachable by typing "/". */
function InsertMenu({ editor, onPick, compact }: { editor: Editor; onPick: (kind: PickKind) => void; compact?: boolean }) {
  const { t } = useT();
  return (
    <Menu shadow="md" width={230} position={compact ? 'right-start' : 'bottom-start'} withinPortal>
      <Menu.Target>
        <Tooltip label={t('webBlogEditor.insertHelp')}>
          {compact ? (
            <ActionIcon variant="default" radius="xl" size="md" aria-label={t('webBlogEditor.insert')}>
              <IconPlus size={16} />
            </ActionIcon>
          ) : (
            <Button size="compact-sm" variant="light" leftSection={<IconPlus size={14} />}>
              {t('webBlogEditor.insert')}
            </Button>
          )}
        </Tooltip>
      </Menu.Target>
      <Menu.Dropdown mah={420} style={{ overflowY: 'auto' }}>
        {BLOCK_ITEMS.map((item) => (
          <Menu.Item key={item.key} leftSection={<item.icon size={16} />} onClick={() => item.run(editor, onPick)}>
            {t(`webBlogEditor.b.${item.key}` as 'webBlogEditor.b.h2')}
          </Menu.Item>
        ))}
      </Menu.Dropdown>
    </Menu>
  );
}

/** G10.3: controls for the block the cursor is in: table rows, box type, FAQ, button text, gallery. */
function BlockBar({ editor }: { editor: Editor }) {
  const { t } = useT();
  const state = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      table: e.isActive('table'),
      callout: e.isActive('callout') ? ((e.getAttributes('callout').kind as CalloutKind) ?? 'tip') : null,
      faq: e.isActive('faqBlock'),
      wa: e.isActive('waButton') ? String(e.getAttributes('waButton').label ?? '') : null,
      gallery: e.isActive('gallery') ? String(e.getAttributes('gallery').columns ?? '3') : null,
    }),
  });
  if (!state.table && !state.callout && !state.faq && state.wa === null && state.gallery === null) return null;
  const c = () => editor.chain().focus();
  return (
    <Group gap={6} className={classes.details} wrap="wrap">
      {state.table ? (
        <>
          <Text size="xs" fw={600}>
            {t('webBlogEditor.b.table')}
          </Text>
          <Button size="compact-xs" variant="default" onClick={() => c().addRowAfter().run()}>
            {t('webBlogEditor.rowAdd')}
          </Button>
          <Button size="compact-xs" variant="default" onClick={() => c().addColumnAfter().run()}>
            {t('webBlogEditor.colAdd')}
          </Button>
          <Button size="compact-xs" variant="default" onClick={() => c().deleteRow().run()}>
            {t('webBlogEditor.rowDelete')}
          </Button>
          <Button size="compact-xs" variant="default" onClick={() => c().deleteColumn().run()}>
            {t('webBlogEditor.colDelete')}
          </Button>
          <Button size="compact-xs" variant="default" onClick={() => c().toggleHeaderRow().run()}>
            {t('webBlogEditor.headerRow')}
          </Button>
          <Button size="compact-xs" variant="subtle" color="red" leftSection={<IconTrash size={12} />} onClick={() => c().deleteTable().run()}>
            {t('webBlogEditor.tableDelete')}
          </Button>
        </>
      ) : null}
      {state.callout ? (
        <>
          <Text size="xs" fw={600}>
            {t('webBlogEditor.box')}
          </Text>
          <SegmentedControl
            size="xs"
            value={state.callout}
            onChange={(k) => c().setCalloutKind(k as CalloutKind).run()}
            data={CALLOUT_KINDS.map((k) => ({ value: k, label: t(`webBlogEditor.b.${k}`) }))}
          />
          <Button size="compact-xs" variant="subtle" color="red" onClick={() => c().lift('callout').run()}>
            {t('webBlogEditor.boxRemove')}
          </Button>
        </>
      ) : null}
      {state.faq ? (
        <>
          <Button size="compact-xs" variant="light" leftSection={<IconPlus size={12} />} onClick={() => editor.chain().focus().addFaqQuestion().run()}>
            {t('webBlogEditor.faqAdd')}
          </Button>
          <Text size="xs" c="dimmed">
            {t('webBlogEditor.faqHelp')}
          </Text>
        </>
      ) : null}
      {state.wa !== null ? (
        <TextInput
          size="xs"
          label={t('webBlogEditor.waLabel')}
          description={t('webBlogEditor.waHelp')}
          maxLength={60}
          value={state.wa}
          onChange={(e) => editor.chain().updateAttributes('waButton', { label: e.currentTarget.value }).run()}
        />
      ) : null}
      {state.gallery !== null ? (
        <>
          <Text size="xs" fw={600}>
            {t('webBlogEditor.galleryColumns')}
          </Text>
          <SegmentedControl size="xs" value={state.gallery} onChange={(v) => editor.chain().updateAttributes('gallery', { columns: v }).run()} data={['2', '3']} />
        </>
      ) : null}
    </Group>
  );
}

function PhotoButton({ editor, photos, onUpload }: { editor: Editor; photos: PhotoOption[]; onUpload: (files: File[]) => void }) {
  const { t } = useT();
  const [opened, setOpened] = useState(false);
  return (
    <Popover opened={opened} onChange={setOpened} position="bottom" withArrow trapFocus>
      <Popover.Target>
        <div>
          <ToolButton label={t('webBlog.toolPhoto')} onClick={() => setOpened((o) => !o)}>
            <IconPhoto size={16} />
          </ToolButton>
        </div>
      </Popover.Target>
      <Popover.Dropdown>
        <FileButton
          accept={PHOTO_TYPES.join(',')}
          multiple
          onChange={(files) => {
            setOpened(false);
            if (files.length) onUpload(files);
          }}
        >
          {(props) => (
            <Button {...props} size="xs" variant="light" fullWidth leftSection={<IconUpload size={14} />}>
              {t('webBlogPhoto.upload')}
            </Button>
          )}
        </FileButton>
        <Text size="xs" c="dimmed" mt={4} mb="sm" maw={260}>
          {t('webBlogPhoto.dropHint')}
        </Text>
        <Select
          size="xs"
          w={260}
          label={t('webBlog.photoFromLibrary')}
          placeholder={photos.length ? t('webBlog.photoPick') : t('webBlog.photoNone')}
          data={photos.map((p) => ({ value: p.value, label: p.label }))}
          searchable
          onChange={(id) => {
            const photo = photos.find((p) => p.value === id);
            if (photo)
              editor
                .chain()
                .focus()
                .insertContent({ type: 'image', attrs: { src: photo.url, alt: photo.label, materialId: photo.value } })
                .run();
            setOpened(false);
          }}
        />
      </Popover.Dropdown>
    </Popover>
  );
}

/** G10.1: the selected photo's alt text, title, caption, description, size and alignment. */
function PhotoDetails({ editor, onAltText }: { editor: Editor; onAltText?: Props['onAltText'] }) {
  const { t } = useT();
  const [writingAlt, setWritingAlt] = useState(false);
  const attrs = useEditorState({
    editor,
    selector: ({ editor: e }) => (e.isActive('image') ? (e.getAttributes('image') as Record<string, string | null>) : null),
  });
  if (!attrs) return null;
  const set = (key: string, value: string) => editor.chain().updateAttributes('image', { [key]: value }).run();
  return (
    <Stack gap={6} className={classes.details}>
      <Group justify="space-between">
        <Text size="sm" fw={600}>
          {t('webBlogPhoto.details')}
        </Text>
        <Group gap="xs">
          {!attrs.alt?.trim() ? (
            <Text size="xs" c="orange">
              {t('webBlogPhoto.altMissing')}
            </Text>
          ) : null}
          {onAltText && attrs.materialId ? (
            <Button
              size="compact-xs"
              variant="light"
              leftSection={<IconSparkles size={12} />}
              loading={writingAlt}
              onClick={async () => {
                setWritingAlt(true);
                const alt = await onAltText(attrs.materialId!).finally(() => setWritingAlt(false));
                if (alt) set('alt', alt);
              }}
            >
              {t('webBlogAssist.altAi')}
            </Button>
          ) : null}
        </Group>
      </Group>
      <Group grow align="flex-start" gap="xs">
        <TextInput
          size="xs"
          label={t('webBlogPhoto.alt')}
          description={t('webBlogPhoto.altHelp')}
          maxLength={250}
          value={attrs.alt ?? ''}
          onChange={(e) => set('alt', e.currentTarget.value)}
        />
        <TextInput size="xs" label={t('webBlogPhoto.title')} maxLength={200} value={attrs.title ?? ''} onChange={(e) => set('title', e.currentTarget.value)} />
      </Group>
      <TextInput
        size="xs"
        label={t('webBlogPhoto.caption')}
        description={t('webBlogPhoto.captionHelp')}
        maxLength={300}
        value={attrs.caption ?? ''}
        onChange={(e) => set('caption', e.currentTarget.value)}
      />
      <Textarea
        size="xs"
        label={t('webBlogPhoto.description')}
        description={t('webBlogPhoto.descriptionHelp')}
        autosize
        minRows={1}
        maxLength={1000}
        value={attrs.description ?? ''}
        onChange={(e) => set('description', e.currentTarget.value)}
      />
      <Group gap="md">
        <div>
          <Text size="xs" fw={500} mb={2}>
            {t('webBlogPhoto.size')}
          </Text>
          <SegmentedControl
            size="xs"
            value={(attrs.size as PhotoSize) || 'normal'}
            onChange={(v) => set('size', v)}
            data={[
              { value: 'normal', label: t('webBlogPhoto.sizeNormal') },
              { value: 'wide', label: t('webBlogPhoto.sizeWide') },
              { value: 'full', label: t('webBlogPhoto.sizeFull') },
            ]}
          />
        </div>
        <div>
          <Text size="xs" fw={500} mb={2}>
            {t('webBlogPhoto.align')}
          </Text>
          <SegmentedControl
            size="xs"
            value={(attrs.align as PhotoAlign) || 'center'}
            onChange={(v) => set('align', v)}
            data={[
              { value: 'left', label: t('webBlogPhoto.alignLeft') },
              { value: 'center', label: t('webBlogPhoto.alignCenter') },
              { value: 'right', label: t('webBlogPhoto.alignRight') },
            ]}
          />
        </div>
      </Group>
    </Stack>
  );
}

/**
 * The blog text editor (G9.1): headings, lists, quotes, links and library photos. The server
 * cleans the HTML again before saving, so the editor is a convenience, not the safety net.
 */
export function PostEditor({ initialJson, initialHtml, photos, onChange, onPhotoUploaded, onReady, onAssist, onAltText, postId, toolbarExtra }: Props) {
  const { t } = useT();
  // G11.2: Ctrl/⌘+K opens the link box on the selected words.
  const [linkSignal, setLinkSignal] = useState(0);
  const [linkOpen, setLinkOpen] = useState(false);
  const insertUploads = useInsertUploads(onPhotoUploaded);
  const [picking, setPicking] = useState<PickKind | null>(null);
  // The "/" menu is made once; it opens pickers through the (stable) state setter.
  const [slash] = useState(() => slashCommand(setPicking));
  // The editor's own handlers run before React state exists; they reach it through a ref.
  const editorRef = useRef<Editor | null>(null);
  const editor = useEditor({
    // Next renders on the server first; TipTap must wait for the browser.
    immediatelyRender: false,
    extensions: [
      StarterKit.configure({
        heading: { levels: [2, 3, 4] },
        // G10.3: links within the site are plain; outside links get rel/target only when asked.
        link: { openOnClick: false, autolink: true, defaultProtocol: 'https', HTMLAttributes: { target: null, rel: null } },
      }),
      BlogImage,
      Highlight,
      // G10.3 blocks.
      TableKit.configure({ table: { resizable: false } }),
      Youtube.configure({ nocookie: true, width: 640, height: 360, modestBranding: true }),
      ...BLOG_BLOCKS,
      Placeholder.configure({
        includeChildren: true,
        placeholder: ({ node, editor: e }) =>
          node.type.name === 'faqQuestion'
            ? t('webBlogEditor.faqQuestion')
            : node.type.name === 'paragraph' && !e.isActive('table')
              ? t('webBlogEditor.placeholder')
              : '',
      }),
      slash,
    ],
    content: initialJson ?? initialHtml ?? '',
    editorProps: {
      attributes: { class: classes.content, 'aria-label': t('webBlog.bodyLabel') },
      // G10.3: Google Docs and Word styling never reaches the post.
      transformPastedHTML: cleanPastedHtml,
      handleKeyDown: (view, event) => {
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
          event.preventDefault();
          if (view.state.selection.empty) setLinkOpen(true);
          else setLinkSignal((n) => n + 1);
          return true;
        }
        return false;
      },
      // G10.1: drop or paste photos straight into the post.
      handleDrop: (view, event, _slice, moved) => {
        const files = Array.from(event.dataTransfer?.files ?? []).filter((f) => PHOTO_TYPES.includes(f.type));
        if (moved || !files.length || !editorRef.current) return false;
        event.preventDefault();
        const pos = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos;
        void insertUploads(editorRef.current, files, pos);
        return true;
      },
      handlePaste: (_view, event) => {
        const files = Array.from(event.clipboardData?.files ?? []).filter((f) => PHOTO_TYPES.includes(f.type));
        if (!files.length || !editorRef.current) return false;
        event.preventDefault();
        void insertUploads(editorRef.current, files);
        return true;
      },
    },
    onUpdate: ({ editor: e }) => onChange({ html: e.getHTML(), json: e.getJSON() as Record<string, unknown> }),
  });
  useEffect(() => {
    editorRef.current = editor;
    if (editor) onReady?.(editor);
  }, [editor, onReady]);
  if (!editor) return <div className={classes.frame} />;
  return (
    <Stack gap={0} className={classes.frame}>
      {/* G11.1: a slim toolbar; formatting appears on selected text and "+" on an empty line. */}
      <Group gap={4} className={classes.toolbar} wrap="wrap" justify="space-between">
        <Group gap={4} wrap="wrap">
          <InsertMenu editor={editor} onPick={setPicking} />
          <PhotoButton editor={editor} photos={photos} onUpload={(files) => void insertUploads(editor, files)} />
          <Popover opened={linkOpen} onChange={setLinkOpen} position="bottom-start" withArrow trapFocus shadow="md">
            <Popover.Target>
              <div>
                <ToolButton label={t('webBlogCanvas.linkTool')} active={editor.isActive('link')} onClick={() => setLinkOpen((o) => !o)}>
                  <IconLink size={16} />
                </ToolButton>
              </div>
            </Popover.Target>
            <Popover.Dropdown>{linkOpen ? <LinkPicker editor={editor} postId={postId} onDone={() => setLinkOpen(false)} /> : null}</Popover.Dropdown>
          </Popover>
          {toolbarExtra}
        </Group>
        <Group gap={2}>
          <ToolButton label={t('webBlog.toolUndo')} onClick={() => editor.chain().focus().undo().run()}>
            <IconArrowBackUp size={16} />
          </ToolButton>
          <ToolButton label={t('webBlog.toolRedo')} onClick={() => editor.chain().focus().redo().run()}>
            <IconArrowForwardUp size={16} />
          </ToolButton>
        </Group>
      </Group>
      <PhotoDetails editor={editor} onAltText={onAltText} />
      <BlockBar editor={editor} />
      <BlockPicker editor={editor} kind={picking} photos={photos} onClose={() => setPicking(null)} />
      <SelectionToolbar editor={editor} postId={postId} onAssist={onAssist} linkSignal={linkSignal} />
      <FloatingMenu editor={editor} options={{ placement: 'left', offset: 12 }}>
        <InsertMenu editor={editor} onPick={setPicking} compact />
      </FloatingMenu>
      <EditorContent editor={editor} />
    </Stack>
  );
}
