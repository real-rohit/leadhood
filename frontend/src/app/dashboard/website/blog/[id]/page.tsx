'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ActionIcon,
  Alert,
  Anchor,
  Drawer,
  Kbd,
  Menu,
  Tabs,
  Tooltip,
  Autocomplete,
  Box,
  Button,
  Group,
  Modal,
  Select,
  Stack,
  Switch,
  TagsInput,
  Text,
  Textarea,
  TextInput,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  IconChartBar,
  IconChecklist,
  IconChevronDown,
  IconDots,
  IconKeyboard,
  IconLayoutSidebarRight,
  IconSettings,
} from '@tabler/icons-react';
import { useMediaQuery } from '@mantine/hooks';
import { ChecklistPanel, type ChecklistAction } from '@/components/website/blog/editor/ChecklistPanel';
import { CoverField } from '@/components/website/blog/editor/CoverField';
import { StatusBar, type EditorMode } from '@/components/website/blog/editor/StatusBar';
import { PublishPanel } from '@/components/website/blog/editor/PublishPanel';
import classes from '@/components/website/blog/post-editor.module.css';
import { IconArrowLeft, IconDeviceFloppy, IconExternalLink, IconRefresh, IconSend, IconSparkles, IconTrash, IconEye, IconLink, IconHistory, IconUsers } from '@tabler/icons-react';
import dayjs from 'dayjs';
import { useT } from '@/i18n/app';
import { BlogService, type BlogPost, type PostInput, type SaveReason } from '@/services/blog.service';
import { MarketingMaterialsService, type MarketingMaterial } from '@/services/marketing-materials.service';
import { uploadPhoto } from '@/components/website/blog/blog-image';
import { SitesService, siteUrl } from '@/services/sites.service';
import { PostEditor, type PhotoOption } from '@/components/website/blog/PostEditor';
import { StateBadge } from '@/components/website/blog/StateBadge';
import { useRefreshText } from '@/components/website/blog/BlogCalendar';
import { PostSearchCard } from '@/components/website/blog/BlogSearchCard';
import { PostPerformanceCard } from '@/components/website/blog/PostPerformanceCard';
import { SeoPanel } from '@/components/website/blog/SeoPanel';
import { PreviewModal } from '@/components/website/blog/PreviewModal';
import { PostHistory } from '@/components/website/blog/PostHistory';
import { AuthorsModal } from '@/components/website/blog/AuthorsModal';
import { useBlogAssist, type AssistContext } from '@/components/website/blog/BlogAssist';
import type { Editor } from '@tiptap/react';
import { detectLanguage, plainText } from '@/lib/seo-analysis';
import { analyzePost, resolveSeoTemplate } from '@/lib/seo-analysis';
import { useAuthStore } from '@/store/auth.store';

type PanelTab = 'checklist' | 'seo' | 'settings' | 'publish' | 'results';
/** The editor's simple/advanced choice, per browser (a convenience). */
const MODE_KEY = 'vq.blogEditor.mode';

/**
 * G9.1: write one blog post, then publish it now or at a set time.
 * G11.1: a writing canvas (cover, title, summary, text) with one side panel — checklist, SEO,
 * settings, publish, results — a slim top bar and a status bar.
 */
export default function BlogPostPage() {
  const { t } = useT();
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { data: post } = useQuery({ queryKey: ['blog-post', id], queryFn: () => BlogService.get(id) });
  const { data: mine } = useQuery({ queryKey: ['my-site'], queryFn: () => SitesService.get() });
  const { data: materials = [] } = useQuery({ queryKey: ['marketing-materials'], queryFn: () => MarketingMaterialsService.list() });
  const photos: PhotoOption[] = useMemo(
    () => materials.filter((m) => m.mediaType === 'image').map((m) => ({ value: m.id, label: m.name, url: m.url })),
    [materials],
  );

  const [draft, setDraft] = useState<PostInput>({});
  const [previewOpen, setPreviewOpen] = useState(false);
  // G11.1: one side panel (a bottom sheet on small screens), focus mode, simple/advanced.
  const [tab, setTab] = useState<PanelTab>('checklist');
  const [panelOpen, setPanelOpen] = useState(false);
  const [focus, setFocus] = useState(false);
  const [coverOpen, setCoverOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const titleRef = useRef<HTMLTextAreaElement | null>(null);
  const summaryRef = useRef<HTMLTextAreaElement | null>(null);
  const narrow = useMediaQuery('(max-width: 1080px)');
  const openTab = (next: PanelTab) => {
    setTab(next);
    setFocus(false);
    if (narrow) setPanelOpen(true);
  };
  const [mode, setMode] = useState<EditorMode>('simple');
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(MODE_KEY);
      if (saved === 'simple' || saved === 'advanced') setMode(saved);
    } catch {
      /* private window: keep the default */
    }
  }, []);
  const setModeSaved = (m: EditorMode) => {
    setMode(m);
    try {
      window.localStorage.setItem(MODE_KEY, m);
    } catch {
      /* not kept */
    }
  };
  // G10.4: the writing assistant works on the editor and the post as it is now.
  const [editorInstance, setEditorInstance] = useState<Editor | null>(null);
  const assist = useBlogAssist({
    editor: editorInstance,
    // Read when an action runs: the post as it is now, unsaved changes included.
    context: (): AssistContext => {
      const cur = { ...(post ?? ({} as BlogPost)), ...draft } as BlogPost;
      const body = plainText(cur.bodyHtml ?? '');
      const lang = detectLanguage(`${cur.title ?? ''} ${body}`);
      return {
        postId: id,
        title: cur.title ?? '',
        body,
        focusKeyphrase: cur.focusKeyphrase ?? '',
        language: lang === 'hindi' ? 'Hindi' : lang === 'hinglish' ? 'Hinglish' : 'English',
      };
    },
    onUseOption: (action, value) => {
      if (action === 'keyphrases') set('focusKeyphrase', value);
      if (action === 'seo_titles') set('seoTitle', value);
      if (action === 'meta_descriptions') set('seoDescription', value);
    },
  });
  const orgName = useAuthStore((s) => s.userProfile?.organizationName);
  const { data: allPosts } = useQuery({ queryKey: ['blog-posts'], queryFn: () => BlogService.list() });
  // Each loaded version starts with no unsaved changes — except what was typed while it saved.
  const loadedAt = post?.updatedAt;
  const keepDraft = useRef<PostInput | null>(null);
  useEffect(() => {
    setDraft(keepDraft.current ?? {});
    keepDraft.current = null;
  }, [id, loadedAt]);
  const draftRef = useRef<PostInput>({});
  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);
  // G10.3: the next save of a restored version is kept as "restored" in the history.
  const restoring = useRef(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [authorsOpen, setAuthorsOpen] = useState(false);
  const { data: authors = [] } = useQuery({ queryKey: ['blog-authors'], queryFn: () => BlogService.authors() });
  const dirty = Object.keys(draft).length > 0;
  const v = { ...(post ?? ({} as BlogPost)), ...draft } as BlogPost;
  const set = <K extends keyof PostInput>(k: K, value: PostInput[K]) => setDraft((d) => ({ ...d, [k]: value }));

  // Unsaved text is not lost by closing the tab by mistake.
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const setPost = (p: BlogPost) => {
    queryClient.setQueryData(['blog-post', id], p);
    void queryClient.invalidateQueries({ queryKey: ['blog-posts'] });
  };
  const onError = (err: Error) => notifications.show({ color: 'red', message: err.message });
  const [autoState, setAutoState] = useState<{ at: string | null; error: string | null }>({ at: null, error: null });
  const save = useMutation({
    mutationFn: ({ input, reason }: { input: PostInput; reason: SaveReason }) => BlogService.update(id, input, reason),
    onSuccess: (p, { input, reason }) => {
      // Changes typed while it was saving stay unsaved.
      const now = draftRef.current;
      const left = Object.fromEntries(
        Object.entries(now).filter(([k, val]) => input[k as keyof PostInput] !== val),
      ) as PostInput;
      keepDraft.current = left;
      if (reason === 'restore') restoring.current = false;
      setPost(p);
      if (reason === 'autosave') {
        setAutoState({ at: p.updatedAt, error: null });
        return;
      }
      setAutoState({ at: null, error: null });
      notifications.show({ color: 'green', message: t('webBlog.saved') });
      // G10.1: a photo the safety filter removed is said, never dropped silently.
      for (const w of p.warnings ?? []) notifications.show({ color: 'orange', autoClose: 10000, message: w });
    },
    onError: (err: Error, { reason }) => {
      // Autosave says what went wrong once, not on every try.
      if (reason === 'autosave') {
        setAutoState((s) => {
          if (s.error !== err.message) notifications.show({ color: 'red', message: err.message });
          return { at: s.at, error: err.message };
        });
      } else onError(err);
    },
  });
  // G11.4: publishing works on the saved post: unsaved changes are saved first.
  const saveFirst = async () => {
    if (!dirty) return;
    const p = await BlogService.update(id, draft, restoring.current ? 'restore' : 'save');
    restoring.current = false;
    setPost(p);
  };
  const saveNow = () => save.mutate({ input: draft, reason: restoring.current ? 'restore' : 'save' });
  // G10.3: drafts and scheduled posts save themselves a few seconds after typing stops. A live
  // post is only saved on purpose, because saving changes the site.
  const canAutosave = post ? post.state !== 'published' : false;
  useEffect(() => {
    if (!dirty || !canAutosave || save.isPending) return;
    const timer = setTimeout(() => save.mutate({ input: draft, reason: restoring.current ? 'restore' : 'autosave' }), 4000);
    return () => clearTimeout(timer);
  }, [draft, dirty, canAutosave, save]);
  const uploadCover = useMutation({
    mutationFn: (file: File) => uploadPhoto(file),
    onSuccess: (m) => {
      void queryClient.invalidateQueries({ queryKey: ['marketing-materials'] });
      queryClient.setQueryData<MarketingMaterial[]>(['marketing-materials'], (old) => [m, ...(old ?? [])]);
      set('coverMaterialId', m.id);
    },
    onError,
  });
  // G9.3: refresh hints, sharing.
  const { data: plan } = useQuery({ queryKey: ['blog-plan'], queryFn: () => BlogService.plan() });
  const refreshText = useRefreshText();
  const markFresh = useMutation({
    mutationFn: () => BlogService.markFresh(id),
    onSuccess: (p) => {
      setPost(p);
      void queryClient.invalidateQueries({ queryKey: ['blog-plan'] });
    },
    onError,
  });
  const remove = useMutation({
    mutationFn: () => BlogService.remove(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['blog-posts'] });
      router.push('/dashboard/website/blog');
    },
    onError,
  });

  // Ctrl/Cmd+S saves.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (dirty && !save.isPending) saveNow();
      }
      // G11.1: preview and the shortcut list.
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        setPreviewOpen(true);
      }
      if ((e.ctrlKey || e.metaKey) && e.key === '/') {
        e.preventDefault();
        setShortcutsOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!post) return null;
  const subdomain = mine?.site?.site.subdomain;
  const liveUrl = subdomain && post.state === 'published' ? siteUrl(subdomain, post.path) : null;
  const cover = photos.find((p) => p.value === v.coverMaterialId);
  // Counted from the text as it is now, so it goes down while the owner types.
  const fillInsLeft = (v.bodyHtml ?? '').split('[Fill in:').length - 1;
  const siteName = orgName || v.authorName || '';
  const siteAddress = subdomain ? siteUrl(subdomain, '/blog/') : '';
  const siteHost = siteAddress ? new URL(siteAddress, 'http://x').host : null;
  // G10.2: the SEO and readability checks, as the owner types.
  const analysis = analyzePost({
    title: v.title ?? '',
    seoTitle: resolveSeoTemplate(v.seoTitle || '%title% %sep% %site%', { title: v.title ?? '', site: siteName, excerpt: v.excerpt ?? '' }),
    metaDescription: v.seoDescription || v.excerpt || '',
    slug: v.slug ?? '',
    html: v.bodyHtml ?? '',
    coverAlt: v.coverAlt || cover?.label || null,
    hasCover: Boolean(cover),
    focusKeyphrase: v.focusKeyphrase ?? '',
    relatedKeyphrases: v.relatedKeyphrases ?? [],
    siteHost,
    otherKeyphrases: (allPosts ?? []).filter((p) => p.id !== post.id && p.focusKeyphrase).map((p) => p.focusKeyphrase!),
    // G12.2: freshness and a named author count for AI answers.
    updatedAt: post.updatedAt,
    hasAuthor: Boolean(v.authorId),
  });
  const keyphraseSuggestions = [
    ...new Set([...(plan?.search.byPost[post.id]?.searches.map((q) => q.query) ?? []), ...(post.ai?.target ? [post.ai.target] : [])]),
  ];


  const aiMenu = (
    <Menu shadow="md" width={240} position="bottom-start" withinPortal>
      <Menu.Target>
        <Button size="compact-sm" variant="subtle" leftSection={<IconSparkles size={14} />} rightSection={<IconChevronDown size={12} />} loading={Boolean(assist.running)}>
          {t('webBlogCanvas.aiWrite')}
        </Button>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Label>{t('webBlogAssist.help')}</Menu.Label>
        {(['outline', 'intro', 'conclusion', 'faq', 'tldr'] as const).map((a) => (
          <Menu.Item key={a} onClick={() => void assist.run(a)}>
            {t(`webBlogAssist.a.${a}`)}
          </Menu.Item>
        ))}
        <Menu.Divider />
        <Menu.Item leftSection={<IconLink size={14} />} onClick={() => void assist.openLinks()}>
          {t('webBlogAssist.links')}
        </Menu.Item>
      </Menu.Dropdown>
    </Menu>
  );

  // G11.1: the checklist's buttons take the owner to the place to fix it.
  const onChecklist = (a: ChecklistAction) => {
    const ed = editorInstance;
    if (a === 'title') titleRef.current?.focus();
    else if (a === 'summary') summaryRef.current?.focus();
    else if (a === 'cover') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      setCoverOpen(true);
    } else if (a === 'keyphrase' || a === 'seo') openTab('seo');
    else if (a === 'length') void assist.run('outline');
    else if (a === 'links') document.getElementById('vq-link-ideas')?.scrollIntoView({ behavior: 'smooth' });
    else if (ed && (a === 'alt' || a === 'fillins')) {
      let at: { from: number; to: number } | null = null;
      ed.state.doc.descendants((node, pos) => {
        if (at) return false;
        if (a === 'alt' && node.type.name === 'image' && !String(node.attrs.alt ?? '').trim()) at = { from: pos, to: pos + node.nodeSize };
        if (a === 'fillins' && node.isText && node.text?.includes('[Fill in:')) {
          const i = node.text.indexOf('[Fill in:');
          at = { from: pos + i, to: pos + node.text.length };
        }
        return !at;
      });
      if (at) {
        const { from, to } = at as { from: number; to: number };
        if (a === 'alt') ed.chain().focus().setNodeSelection(from).scrollIntoView().run();
        else ed.chain().focus().setTextSelection({ from, to }).scrollIntoView().run();
      }
    }
  };

  const panel = (
    <Tabs value={tab} onChange={(v2) => setTab((v2 as PanelTab) ?? 'checklist')} keepMounted={false} styles={{ tab: { padding: '8px 10px', fontSize: 13 } }}>
      <Tabs.List mb="md" grow>
        <Tabs.Tab value="checklist" leftSection={<IconChecklist size={14} />}>
          {t('webBlogCanvas.tabChecklist')}
        </Tabs.Tab>
        <Tabs.Tab value="seo">{t('webBlogCanvas.tabSeo')}</Tabs.Tab>
        <Tabs.Tab value="publish">{t('webBlogCanvas.tabPublish')}</Tabs.Tab>
        <Tooltip label={t('webBlogCanvas.tabSettings')}>
          <Tabs.Tab value="settings" aria-label={t('webBlogCanvas.tabSettings')}>
            <IconSettings size={16} />
          </Tabs.Tab>
        </Tooltip>
        {post.state === 'published' ? (
          <Tooltip label={t('webBlogCanvas.tabResults')}>
            <Tabs.Tab value="results" aria-label={t('webBlogCanvas.tabResults')}>
              <IconChartBar size={16} />
            </Tabs.Tab>
          </Tooltip>
        ) : null}
      </Tabs.List>
      <Tabs.Panel value="checklist">
        <ChecklistPanel post={v} analysis={analysis} fillInsLeft={fillInsLeft} editor={editorInstance} published={post.state === 'published'} onAction={onChecklist} />
      </Tabs.Panel>
      <Tabs.Panel value="seo">
        <SeoPanel
          bare
          simple={mode === 'simple'}
          onAi={(fix) => (fix === 'links' ? void assist.openLinks() : void assist.run(fix))}
          post={v}
          set={set}
          analysis={analysis}
          siteName={siteName}
          addressBase={siteAddress.replace(/^https?:\/\/\/?/, '')}
          suggestions={keyphraseSuggestions}
          photos={photos}
          coverUrl={cover?.url ?? null}
        />
      </Tabs.Panel>
      <Tabs.Panel value="settings">
        <Stack gap="sm">
                {cover ? (
                  <TextInput
                    label={t('webBlogPhoto.coverAlt')}
                    description={t('webBlogPhoto.altHelp')}
                    placeholder={cover.label}
                    maxLength={300}
                    value={v.coverAlt ?? ''}
                    onChange={(e) => set('coverAlt', e.currentTarget.value)}
                  />
                ) : null}
                <TagsInput
                  label={t('webBlog.tags')}
                  description={t('webBlog.tagsHelp')}
                  maxTags={8}
                  value={v.tags ?? []}
                  onChange={(value) => set('tags', value)}
                  splitChars={[',']}
                  clearable
                />
                <Autocomplete
                  label={t('webBlogEditor.category')}
                  description={t('webBlogEditor.categoryHelp')}
                  maxLength={60}
                  data={[...new Set((allPosts ?? []).map((p) => p.category).filter((c): c is string => Boolean(c)))]}
                  value={v.category ?? ''}
                  onChange={(value) => set('category', value || null)}
                />
                <Switch
                  label={t('webBlogEditor.toc')}
                  description={t('webBlogEditor.tocHelp')}
                  checked={v.showToc ?? false}
                  onChange={(e) => set('showToc', e.currentTarget.checked)}
                />
                <Select
                  label={t('webBlog.author')}
                  description={t('webBlogEditor.authorHelp')}
                  placeholder={authors.length ? t('webBlogEditor.authorPick') : t('webBlogEditor.authorsNone')}
                  data={authors.map((a) => ({ value: a.id, label: a.name }))}
                  value={v.authorId ?? null}
                  onChange={(value) => set('authorId', value)}
                  clearable
                />
                <Anchor component="button" size="xs" onClick={() => setAuthorsOpen(true)} w="fit-content">
                  <Group gap={4}>
                    <IconUsers size={12} />
                    {t('webBlogEditor.authorsManage')}
                  </Group>
                </Anchor>
                {!v.authorId ? (
                  <TextInput
                    label={t('webBlogEditor.authorNameOnly')}
                    placeholder={t('webBlog.authorPlaceholder')}
                    maxLength={120}
                    value={v.authorName ?? ''}
                    onChange={(e) => set('authorName', e.currentTarget.value)}
                  />
                ) : null}
        </Stack>
      </Tabs.Panel>
      <Tabs.Panel value="publish">
        <PublishPanel
          post={post}
          v={v}
          dirty={dirty}
          saveFirst={saveFirst}
          onPost={setPost}
          analysis={analysis}
          fillInsLeft={fillInsLeft}
          liveUrl={liveUrl}
          hasSite={Boolean(subdomain)}
          set={set}
        />
      </Tabs.Panel>
      {post.state === 'published' ? (
        <Tabs.Panel value="results">
          <Stack gap="md">
            <PostPerformanceCard postId={post.id} />
            {post.state === 'published' && plan?.search.source ? <PostSearchCard stats={plan.search.byPost[post.id]} /> : null}
          </Stack>
        </Tabs.Panel>
      ) : null}
    </Tabs>
  );

  return (
    <Box className={classes.shell}>
      <Group className={classes.topBar} justify="space-between" wrap="nowrap" gap="sm">
        <Group gap="xs" wrap="nowrap" style={{ minWidth: 0 }}>
          <Tooltip label={t('webBlog.back')}>
            <ActionIcon component={Link} href="/dashboard/website/blog" variant="subtle" color="gray" aria-label={t('webBlog.back')}>
              <IconArrowLeft size={18} />
            </ActionIcon>
          </Tooltip>
          <Text fw={600} size="sm" truncate maw={360} visibleFrom="sm">
            {v.title || t('webBlog.titlePlaceholder')}
          </Text>
          <StateBadge post={post} />
          <Text size="xs" c={autoState.error ? 'red' : 'dimmed'} visibleFrom="xs">
            {save.isPending
              ? t('webBlogEditor.saving')
              : autoState.error
                ? t('webBlogEditor.autosaveFailed')
                : dirty
                  ? t('webBlogEditor.unsaved')
                  : autoState.at
                    ? t('webBlogEditor.autosaved', { time: dayjs(autoState.at).format('HH:mm') })
                    : t('webBlog.allSaved')}
          </Text>
        </Group>
        <Group gap={6} wrap="nowrap">
          {liveUrl ? (
            <Tooltip label={t('webBlog.viewLive')}>
              <ActionIcon visibleFrom="sm" component="a" href={liveUrl} target="_blank" rel="noopener noreferrer" variant="subtle" color="gray" aria-label={t('webBlog.viewLive')}>
                <IconExternalLink size={18} />
              </ActionIcon>
            </Tooltip>
          ) : null}
          <Button size="xs" variant="default" leftSection={<IconEye size={14} />} onClick={() => setPreviewOpen(true)} visibleFrom="sm">
            {t('webBlogPreview.open')}
          </Button>
          <ActionIcon variant="default" size="lg" onClick={() => setPreviewOpen(true)} aria-label={t('webBlogPreview.open')} hiddenFrom="sm">
            <IconEye size={16} />
          </ActionIcon>
          {dirty && !canAutosave ? (
            <Button size="xs" variant="light" leftSection={<IconDeviceFloppy size={14} />} loading={save.isPending} onClick={saveNow}>
              {t('webBlog.save')}
            </Button>
          ) : null}
          <Button size="xs" leftSection={<IconSend size={14} />} onClick={() => openTab('publish')}>
            {post.state === 'draft' ? t('webBlogCanvas.publish') : t('webBlogCanvas.published')}
          </Button>
          <Tooltip label={t('webBlogCanvas.panel')}>
            <ActionIcon variant="default" size="lg" hiddenFrom="lg" onClick={() => setPanelOpen(true)} aria-label={t('webBlogCanvas.panel')}>
              <IconLayoutSidebarRight size={16} />
            </ActionIcon>
          </Tooltip>
          <Menu shadow="md" position="bottom-end" withinPortal>
            <Menu.Target>
              <ActionIcon variant="subtle" color="gray" aria-label={t('webBlogCanvas.more')}>
                <IconDots size={18} />
              </ActionIcon>
            </Menu.Target>
            <Menu.Dropdown>
              {canAutosave ? (
                <Menu.Item leftSection={<IconDeviceFloppy size={14} />} disabled={!dirty} onClick={saveNow}>
                  {t('webBlogCanvas.saveNow')}
                </Menu.Item>
              ) : null}
              <Menu.Item leftSection={<IconHistory size={14} />} onClick={() => setHistoryOpen(true)}>
                {t('webBlogEditor.history')}
              </Menu.Item>
              <Menu.Item leftSection={<IconKeyboard size={14} />} onClick={() => setShortcutsOpen(true)}>
                {t('webBlogCanvas.shortcuts')}
              </Menu.Item>
              <Menu.Divider />
              <Menu.Item
                color="red"
                leftSection={<IconTrash size={14} />}
                onClick={async () => {
                  if (await askConfirm(t('webBlog.deleteConfirm'), { danger: true })) remove.mutate();
                }}
              >
                {t('webBlog.delete')}
              </Menu.Item>
            </Menu.Dropdown>
          </Menu>
        </Group>
      </Group>

      <div className={`${classes.layout} ${focus ? classes.layoutFocus : ''}`}>
        <div className={classes.canvas}>
          <Stack gap="sm" mb="md">
            {plan?.refresh[post.id] ? (
              <Alert color="orange" variant="light" icon={<IconRefresh size={16} />} title={t('webBlogPlan.refreshTitle')}>
                <Stack gap={6}>
                  {plan.refresh[post.id].map((r, i) => (
                    <Text key={i} size="sm">
                      {refreshText(r)}
                    </Text>
                  ))}
                  <Text size="xs" c="dimmed">
                    {t('webBlogPlan.refreshHelp')}
                  </Text>
                  <Button size="xs" variant="light" color="orange" w="fit-content" loading={markFresh.isPending} onClick={() => markFresh.mutate()}>
                    {t('webBlogPlan.markFresh')}
                  </Button>
                </Stack>
              </Alert>
            ) : null}
            {post.ai || fillInsLeft > 0 ? (
              <Alert color={fillInsLeft ? 'warning' : 'teal'} variant="light" icon={<IconSparkles size={16} />} title={post.ai ? t('webBlogAi.editorTitle') : undefined}>
                <Stack gap={4}>
                  <Text size="sm">{fillInsLeft ? t('webBlogAi.editorFillIns', { n: fillInsLeft }) : t('webBlogAi.editorDone')}</Text>
                  {post.ai ? (
                    <>
                      <Text size="xs" c="dimmed">
                        {t('webBlogAi.editorTarget', { target: post.ai.target, language: post.ai.language })}
                      </Text>
                      <Text size="xs" c="dimmed">
                        {post.ai.facts.length
                          ? t('webBlogAi.editorFacts', { facts: post.ai.facts.map((f) => f.label).join(', ') })
                          : t('webBlogAi.editorNoFacts')}
                      </Text>
                    </>
                  ) : null}
                </Stack>
              </Alert>
            ) : null}
          </Stack>
          <CoverField
            cover={cover}
            alt={v.coverAlt ?? ''}
            photos={photos}
            onPick={(id) => set('coverMaterialId', id)}
            onUpload={(file) => uploadCover.mutate(file)}
            uploading={uploadCover.isPending}
            opened={coverOpen}
            onOpenedChange={setCoverOpen}
          />
          <Textarea
            ref={titleRef}
            className={classes.titleInput}
            variant="unstyled"
            autosize
            minRows={1}
            aria-label={t('webBlog.postTitle')}
            placeholder={t('webBlog.titlePlaceholder')}
            maxLength={200}
            value={v.title ?? ''}
            onChange={(e) => set('title', e.currentTarget.value.replace(/\n/g, ' '))}
          />
          <Textarea
            ref={summaryRef}
            className={classes.summaryInput}
            variant="unstyled"
            autosize
            minRows={1}
            mt={6}
            aria-label={t('webBlog.summary')}
            placeholder={t('webBlogCanvas.summaryPlaceholder')}
            maxLength={400}
            value={v.excerpt ?? ''}
            onChange={(e) => set('excerpt', e.currentTarget.value)}
          />
          {post.state === 'published' && v.slug !== post.slug ? (
            <Text size="xs" c="orange" mt={4}>
              {t('webBlog.addressLive')}
            </Text>
          ) : null}
          <PostEditor
            key={post.id}
            postId={post.id}
            initialJson={post.bodyJson}
            initialHtml={post.bodyHtml}
            photos={photos}
            toolbarExtra={aiMenu}
            onChange={({ html, json }) => setDraft((d) => ({ ...d, bodyHtml: html, bodyJson: json }))}
            onPhotoUploaded={() => void queryClient.invalidateQueries({ queryKey: ['marketing-materials'] })}
            onReady={setEditorInstance}
            onAssist={(action, selection, instruction) => void assist.run(action, selection, instruction)}
            onAltText={async (materialId) => {
              try {
                return (await BlogService.altText(materialId, v.title, v.focusKeyphrase ?? undefined)).alt;
              } catch (err) {
                notifications.show({ color: 'red', message: (err as Error).message });
                return null;
              }
            }}
          />
        </div>
        {focus ? null : <aside className={classes.panel} aria-label={t('webBlogCanvas.panel')}>{panel}</aside>}
      </div>
      <StatusBar
        analysis={analysis}
        mode={mode}
        onMode={setModeSaved}
        focus={focus}
        onFocus={() => setFocus((f) => !f)}
        onScores={() => openTab('seo')}
        onShortcuts={() => setShortcutsOpen(true)}
      />
      <Drawer opened={panelOpen} onClose={() => setPanelOpen(false)} position="bottom" size="85%" title={t('webBlogCanvas.panel')}>
        {panel}
      </Drawer>
      <Modal opened={shortcutsOpen} onClose={() => setShortcutsOpen(false)} title={t('webBlogCanvas.shortcuts')} size="sm">
        <Stack gap={6}>
          {(
            [
              ['Ctrl/⌘ + S', 'webBlogCanvas.kSave'],
              ['Ctrl/⌘ + K', 'webBlogCanvas.kLink'],
              ['Ctrl/⌘ + B / I / U', 'webBlogCanvas.kFormat'],
              ['/', 'webBlogCanvas.kBlocks'],
              ['Ctrl/⌘ + Shift + P', 'webBlogCanvas.kPreview'],
              ['Ctrl/⌘ + Z', 'webBlogCanvas.kUndo'],
              ['Ctrl/⌘ + Enter', 'webBlogCanvas.kFaq'],
              ['Ctrl/⌘ + /', 'webBlogCanvas.kHelp'],
            ] as const
          ).map(([keys, label]) => (
            <Group key={keys} justify="space-between">
              <Text size="sm">{t(label)}</Text>
              <Kbd>{keys}</Kbd>
            </Group>
          ))}
        </Stack>
      </Modal>
      <PostHistory
        postId={post.id}
        opened={historyOpen}
        onClose={() => setHistoryOpen(false)}
        onRestore={(r) => {
          restoring.current = true;
          editorInstance?.commands.setContent(r.bodyJson ?? r.bodyHtml, { emitUpdate: false });
          setDraft((d) => ({
            ...d,
            title: r.title,
            excerpt: r.excerpt,
            bodyHtml: editorInstance?.getHTML() ?? r.bodyHtml,
            bodyJson: (editorInstance?.getJSON() as Record<string, unknown> | undefined) ?? r.bodyJson,
          }));
          notifications.show({ color: 'blue', message: t('webBlogEditor.restored') });
        }}
      />
      <AuthorsModal opened={authorsOpen} onClose={() => setAuthorsOpen(false)} photos={photos} onCreated={(a) => set('authorId', a.id)} />
      <PreviewModal opened={previewOpen} onClose={() => setPreviewOpen(false)} postId={post.id} draft={draft} subdomain={subdomain ?? null} />
      {assist.modal}
    </Box>
  );
}
