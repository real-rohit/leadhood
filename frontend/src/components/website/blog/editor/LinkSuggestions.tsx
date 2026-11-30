'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import type { Editor } from '@tiptap/react';
import { useEditorState } from '@tiptap/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Anchor, Badge, Button, Group, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconAlertTriangle, IconLink } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { BlogService } from '@/services/blog.service';
import { isGenericAnchor, phrasePattern, targetPhrases, type Target } from '@/lib/blog-links';

type Found = { target: Target; phrase: string; from: number; to: number };

/** Words in the post that could link to another post, product or page (first free mention each). */
function findSuggestions(editor: Editor, targets: Target[], ignored: Set<string>): Found[] {
  const linked = new Set<string>();
  editor.state.doc.descendants((node) => {
    for (const m of node.marks) if (m.type.name === 'link') linked.add(String(m.attrs.href ?? ''));
    return true;
  });
  const out: Found[] = [];
  for (const target of targets) {
    if (linked.has(target.path) || ignored.has(target.path) || out.some((f) => f.target.path === target.path)) continue;
    for (const phrase of targetPhrases(target)) {
      const re = phrasePattern(phrase);
      let hit: Found | null = null;
      editor.state.doc.descendants((node, pos, parent) => {
        if (hit) return false;
        if (!node.isText || !node.text) return true;
        if (parent && /heading|faqQuestion/.test(parent.type.name)) return false;
        if (node.marks.some((m) => m.type.name === 'link')) return false;
        const m = re.exec(node.text);
        if (m) hit = { target, phrase: m[0], from: pos + m.index, to: pos + m.index + m[0].length };
        return !hit;
      });
      if (hit) {
        out.push(hit);
        break;
      }
    }
    if (out.length >= 8) break;
  }
  return out;
}

/** Link words that tell the reader nothing, and pages linked more than once. */
function linkWarnings(editor: Editor): { generic: string[]; repeated: string[] } {
  const generic: string[] = [];
  const count = new Map<string, number>();
  editor.state.doc.descendants((node) => {
    if (!node.isText) return true;
    const link = node.marks.find((m) => m.type.name === 'link');
    if (!link) return true;
    const href = String(link.attrs.href ?? '');
    count.set(href, (count.get(href) ?? 0) + 1);
    if (isGenericAnchor(node.text ?? '')) generic.push(node.text ?? '');
    return true;
  });
  return { generic, repeated: [...count.entries()].filter(([, n]) => n > 1).map(([href]) => href) };
}

/**
 * G11.2: links Leadhood finds for the post — words that match another post's keyphrase or title,
 * or a product or page name — with one click to add each; and weak links to fix.
 */
export function LinkSuggestions({ editor, postId }: { editor: Editor; postId: string }) {
  const { t } = useT();
  const [ignored, setIgnored] = useState<Set<string>>(new Set());
  const { data: targets = [] } = useQuery({ queryKey: ['blog-link-targets', postId], queryFn: () => BlogService.linkTargets(postId) });
  // Re-read when the text changes.
  const doc = useEditorState({ editor, selector: ({ editor: e }) => e.state.doc });
  const found = useMemo(() => (doc ? findSuggestions(editor, targets, ignored) : []), [doc, editor, targets, ignored]);
  const warnings = useMemo(() => (doc ? linkWarnings(editor) : { generic: [], repeated: [] }), [doc, editor]);
  const kind = { page: t('webBlogEditor.linkPage'), post: t('webBlogEditor.linkPost'), product: t('webBlogEditor.linkProduct') };

  return (
    <Stack gap={6}>
      {found.length ? (
        found.map((f) => (
          <Group key={f.target.path + f.target.title} justify="space-between" wrap="nowrap" gap="xs">
            <div style={{ minWidth: 0 }}>
              <Text size="sm" truncate>
                “{f.phrase}” → {f.target.title}
              </Text>
              <Badge size="xs" variant="light" color="gray" tt="none">
                {kind[f.target.kind]}
              </Badge>
            </div>
            <Group gap={4} wrap="nowrap">
              <Button
                size="compact-xs"
                variant="light"
                leftSection={<IconLink size={12} />}
                onClick={() => editor.chain().focus().setTextSelection({ from: f.from, to: f.to }).setLink({ href: f.target.path, target: null, rel: null }).run()}
              >
                {t('webBlogCanvas.addLink')}
              </Button>
              <Button size="compact-xs" variant="subtle" color="gray" onClick={() => setIgnored((s) => new Set([...s, f.target.path]))}>
                {t('webBlogCanvas.ignore')}
              </Button>
            </Group>
          </Group>
        ))
      ) : (
        <Text size="xs" c="dimmed">
          {t('webBlogCanvas.noLinkIdeas')}
        </Text>
      )}
      {warnings.generic.length ? (
        <Group gap={6} wrap="nowrap" align="flex-start">
          <IconAlertTriangle size={14} color="var(--mantine-color-orange-filled)" />
          <Text size="xs">{t('webBlogCanvas.genericLinks', { words: warnings.generic.slice(0, 3).map((w) => `“${w}”`).join(', ') })}</Text>
        </Group>
      ) : null}
      {warnings.repeated.length ? (
        <Group gap={6} wrap="nowrap" align="flex-start">
          <IconAlertTriangle size={14} color="var(--mantine-color-orange-filled)" />
          <Text size="xs">{t('webBlogCanvas.repeatedLinks', { n: warnings.repeated.length })}</Text>
        </Group>
      ) : null}
    </Stack>
  );
}

/** G11.2: older posts that mention this one: add the link there, one approval each. */
export function InboundLinks({ postId }: { postId: string }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const { data = [], isLoading } = useQuery({ queryKey: ['blog-inbound', postId], queryFn: () => BlogService.inboundLinks(postId) });
  const add = useMutation({
    mutationFn: (fromId: string) => BlogService.addInboundLink(postId, fromId),
    onSuccess: () => {
      notifications.show({ color: 'green', message: t('webBlogCanvas.inboundAdded') });
      void queryClient.invalidateQueries({ queryKey: ['blog-inbound', postId] });
      void queryClient.invalidateQueries({ queryKey: ['blog-performance', postId] });
    },
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });
  if (isLoading) return null;
  if (!data.length)
    return (
      <Text size="xs" c="dimmed">
        {t('webBlogCanvas.inboundNone')}
      </Text>
    );
  return (
    <Stack gap={8}>
      {data.map((s) => (
        <div key={s.postId}>
          <Anchor component={Link} href={`/dashboard/website/blog/${s.postId}`} size="sm" fw={600}>
            {s.title}
          </Anchor>
          <Text size="xs" c="dimmed" mt={2}>
            {s.sentence.split(new RegExp(`(${s.phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'i')).map((part, i) =>
              i % 2 ? (
                <Text key={i} span size="xs" fw={700} c="var(--mantine-color-anchor)">
                  {part}
                </Text>
              ) : (
                part
              ),
            )}
          </Text>
          <Button size="compact-xs" variant="light" mt={4} leftSection={<IconLink size={12} />} loading={add.isPending && add.variables === s.postId} onClick={() => add.mutate(s.postId)}>
            {t('webBlogCanvas.inboundAdd')}
          </Button>
        </div>
      ))}
    </Stack>
  );
}
