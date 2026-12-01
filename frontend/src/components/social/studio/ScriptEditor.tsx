'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Card,
  Group,
  Popover,
  Select,
  SimpleGrid,
  Stack,
  TagsInput,
  Text,
  Textarea,
  TextInput,
  Title,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  IconArrowDown,
  IconArrowUp,
  IconCheck,
  IconMovie,
  IconPlus,
  IconRefresh,
  IconSparkles,
  IconTrash,
  IconWand,
} from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { SitesService } from '@/services/sites.service';
import { StudioDefaultToolSelect } from './process/StudioDefaultToolSelect';

/** The kind a "Generate with" tool fixes (mirrors backend toolKindOf). */
function toolKindOf(toolId: string): StudioBrollKind | null {
  if (toolId === 'own_media') return 'product_photo';
  if (toolId === 'ai_image') return 'ai_image';
  if (toolId.includes(':')) return 'ai_video';
  return null;
}
import {
  STUDIO_MAX_TAKE_SECONDS,
  STUDIO_TOOL_AUTO,
  STUDIO_TOOL_IMPORT,
  type StudioBrollKind,
  type StudioBrollSlot,
  type StudioConfig,
  type StudioProjectDetail,
  type StudioScript,
  type StudioScriptLine,
  videoStudioService,
} from '@/services/video-studio.service';

// Mirrors backend studio-script.util.ts (the server re-checks and re-times every saved script).
const WORDS_PER_SECOND = 2.6;
const MAX_LINE_WORDS = 14;
const MAX_LINES = 60;
const MAX_HASHTAGS = 8;
const BROLL_KINDS: StudioBrollKind[] = ['none', 'product_photo', 'product_video', 'showcase', 'ai_image', 'ai_video', 'stock'];
const PRODUCT_KINDS: StudioBrollKind[] = ['product_photo', 'product_video', 'showcase'];
/** One-click rewrites. The instruction goes to the AI, so it stays English in every app language. */
const QUICK_REWRITES = [
  { key: 'shorter', prompt: 'Make this line shorter. Keep the meaning.' },
  { key: 'simpler', prompt: 'Use simpler, everyday words that are easy to say out loud.' },
  { key: 'punchier', prompt: 'Make it punchier and more energetic, like a strong spoken line.' },
  { key: 'friendlier', prompt: 'Make it warmer and friendlier, like talking to a customer.' },
] as const;

const countWords = (text: string) => (text.trim() ? text.trim().split(/\s+/).length : 0);
const lineSeconds = (text: string) => {
  const words = countWords(text);
  return words ? Math.max(0.8, Math.round((words / WORDS_PER_SECOND) * 10) / 10) : 0;
};
const totalSeconds = (lines: StudioScriptLine[]) => Math.round(lines.reduce((sum, l) => sum + lineSeconds(l.text), 0) * 10) / 10;

/** Next free "l1", "l2"… / "s1", "s2"… id: the shape the backend keeps on save. */
function nextId(prefix: 'l' | 's', taken: string[]): string {
  const used = new Set(taken);
  let n = 1;
  while (used.has(`${prefix}${n}`)) n += 1;
  return `${prefix}${n}`;
}

/** Hook first, call to action last, body in between (what the backend sets on save). */
function withRoles(lines: StudioScriptLine[]): StudioScriptLine[] {
  const last = lines.length - 1;
  return lines.map((l, i) => ({ ...l, role: i === 0 ? 'hook' : i === last && last > 0 ? 'cta' : 'body' }));
}

function prepared(draft: StudioScript): StudioScript {
  const lines = withRoles(draft.lines.map((l) => ({ ...l, text: l.text.trim(), estSeconds: lineSeconds(l.text) })));
  const ids = new Set(lines.map((l) => l.id));
  return {
    ...draft,
    title: draft.title.trim(),
    hook: lines[0]?.text ?? draft.hook,
    cta: draft.cta.trim(),
    lines,
    brollSlots: draft.brollSlots
      .filter((s) => ids.has(s.lineId) && s.kind !== 'none')
      .map((s) => ({ ...s, description: s.description.trim() })),
    estSeconds: totalSeconds(lines),
    editedByUser: true,
  };
}

/** "Rewrite with AI" on one line: quick styles or the person's own instruction. */
function RewriteLineButton({
  disabled,
  loading,
  onRewrite,
}: {
  disabled: boolean;
  loading: boolean;
  onRewrite: (instruction: string) => void;
}) {
  const { t } = useT();
  const [opened, setOpened] = useState(false);
  const [custom, setCustom] = useState('');
  const run = (instruction: string) => {
    setOpened(false);
    setCustom('');
    onRewrite(instruction);
  };
  return (
    <Popover opened={opened} onChange={setOpened} position="bottom-end" withArrow shadow="md" width={300} trapFocus>
      <Popover.Target>
        <Tooltip label={t('webStudio.script.rewrite')} withArrow>
          <ActionIcon
            variant="light"
            aria-label={t('webStudio.script.rewrite')}
            disabled={disabled}
            loading={loading}
            onClick={() => setOpened((o) => !o)}
          >
            <IconWand size={16} />
          </ActionIcon>
        </Tooltip>
      </Popover.Target>
      <Popover.Dropdown>
        <Stack gap="xs">
          <Text size="sm" fw={600}>{t('webStudio.script.rewriteTitle')}</Text>
          <Group gap={6}>
            {QUICK_REWRITES.map((q) => (
              <Button key={q.key} size="compact-xs" variant="light" onClick={() => run(q.prompt)}>
                {t(`webStudio.script.rewrite.${q.key}`)}
              </Button>
            ))}
          </Group>
          <TextInput
            size="xs"
            placeholder={t('webStudio.script.rewritePlaceholder')}
            value={custom}
            maxLength={300}
            onChange={(e) => setCustom(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && custom.trim()) run(custom.trim());
            }}
          />
          <Button size="xs" disabled={!custom.trim()} onClick={() => run(custom.trim())}>
            {t('webStudio.script.rewriteGo')}
          </Button>
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}

/**
 * Script step: the AI's script as editable teleprompter lines. Edit, reorder, add or remove
 * lines, rewrite one line with AI, set the B-roll that plays over a line, then approve it for
 * recording. Locked once takes exist (the takes are matched to these exact lines).
 */
export function ScriptEditor({
  detail,
  config,
  onChanged,
}: {
  detail: StudioProjectDetail;
  config: StudioConfig;
  onChanged: () => void;
}) {
  const { t } = useT();
  const { project, takes } = detail;
  const saved = project.script;
  const [draft, setDraft] = useState<StudioScript | null>(saved);
  const [dirty, setDirty] = useState(false);
  const [rewritingId, setRewritingId] = useState<string | null>(null);

  // Take the server's script whenever it changes, unless the person has unsaved edits.
  useEffect(() => {
    if (!dirty) setDraft(saved);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saved]);

  const locked = takes.length > 0 || !['draft', 'ready_to_record', 'failed'].includes(project.status);
  const approved = project.status !== 'draft' && !!saved;
  const sourceProductIds = useMemo(() => project.source?.productIds ?? [], [project.source?.productIds]);

  // "Generate with" options for each scene's own pick (free to list; nothing is made here).
  const { data: toolList } = useQuery({
    queryKey: ['video-studio', 'generate-tools', detail.project.id, 'script'],
    queryFn: () => videoStudioService.generateTools({ projectId: detail.project.id }),
    staleTime: 60_000,
    retry: false,
  });
  const sceneTools = (toolList?.tools ?? []).filter((tool) => tool.id !== STUDIO_TOOL_IMPORT);
  const { data: productOptions = [] } = useQuery({
    queryKey: ['video-products', ''],
    queryFn: () => SitesService.products(''),
    retry: false,
    staleTime: 60_000,
  });
  const productData = useMemo(() => {
    const known = new Map(productOptions.map((p) => [p.id, p.name]));
    const wanted = new Set<string>([
      ...sourceProductIds,
      ...(draft?.brollSlots.map((s) => s.productId).filter((id): id is string => !!id) ?? []),
    ]);
    const first = [...wanted].map((id) => ({ value: id, label: known.get(id) ?? t('webStudio.new.productPicked') }));
    const rest = productOptions.filter((p) => !wanted.has(p.id)).map((p) => ({ value: p.id, label: p.name }));
    return [...first, ...rest];
  }, [productOptions, sourceProductIds, draft?.brollSlots, t]);

  const change = (fn: (s: StudioScript) => StudioScript) => {
    setDraft((s) => (s ? fn(s) : s));
    setDirty(true);
  };
  const setLine = (id: string, text: string) =>
    change((s) => ({ ...s, lines: s.lines.map((l) => (l.id === id ? { ...l, text, estSeconds: lineSeconds(text) } : l)) }));
  const moveLine = (index: number, by: -1 | 1) =>
    change((s) => {
      const to = index + by;
      if (to < 0 || to >= s.lines.length) return s;
      const lines = [...s.lines];
      [lines[index], lines[to]] = [lines[to], lines[index]];
      return { ...s, lines: withRoles(lines) };
    });
  const addLine = (afterIndex: number) =>
    change((s) => {
      if (s.lines.length >= MAX_LINES) return s;
      const line: StudioScriptLine = { id: nextId('l', s.lines.map((l) => l.id)), text: '', role: 'body', estSeconds: 0 };
      const lines = [...s.lines];
      lines.splice(afterIndex + 1, 0, line);
      return { ...s, lines: withRoles(lines) };
    });
  const removeLine = (id: string) =>
    change((s) => ({
      ...s,
      lines: withRoles(s.lines.filter((l) => l.id !== id)),
      brollSlots: s.brollSlots.filter((b) => b.lineId !== id),
    }));
  const setSlot = (lineId: string, patch: Partial<StudioBrollSlot>) =>
    change((s) => {
      const existing = s.brollSlots.find((b) => b.lineId === lineId);
      if (patch.kind === 'none') return { ...s, brollSlots: s.brollSlots.filter((b) => b.lineId !== lineId) };
      if (existing) {
        const next = { ...existing, ...patch };
        if (!PRODUCT_KINDS.includes(next.kind)) next.productId = null;
        return { ...s, brollSlots: s.brollSlots.map((b) => (b.lineId === lineId ? next : b)) };
      }
      const slot: StudioBrollSlot = {
        id: nextId('s', s.brollSlots.map((b) => b.id)),
        lineId,
        kind: 'product_photo',
        description: '',
        productId: sourceProductIds[0] ?? null,
        ...patch,
      };
      if (!PRODUCT_KINDS.includes(slot.kind)) slot.productId = null;
      return { ...s, brollSlots: [...s.brollSlots, slot] };
    });

  const fail = (e: Error) => notifications.show({ color: 'danger', message: e.message });

  const generate = useMutation({
    mutationFn: () => videoStudioService.generateScript(project.id),
    onSuccess: (p) => {
      setDirty(false);
      setDraft(p.script);
      onChanged();
      notifications.show({ color: 'success', message: t('webStudio.script.written') });
    },
    onError: fail,
  });

  const saveDraft = async (): Promise<StudioScript | null> => {
    if (!draft) return null;
    const p = await videoStudioService.updateProject(project.id, { script: prepared(draft) });
    setDirty(false);
    setDraft(p.script);
    return p.script;
  };
  const save = useMutation({
    mutationFn: saveDraft,
    onSuccess: () => {
      onChanged();
      notifications.show({ color: 'success', message: t('webStudio.script.saved') });
    },
    onError: fail,
  });
  const approve = useMutation({
    mutationFn: async () => {
      if (dirty) await saveDraft();
      return videoStudioService.approveScript(project.id);
    },
    onSuccess: () => {
      onChanged();
      notifications.show({ color: 'success', message: t('webStudio.script.approved') });
    },
    onError: fail,
  });
  const rewrite = useMutation({
    mutationFn: async ({ lineId, instruction }: { lineId: string; instruction: string }) => {
      setRewritingId(lineId);
      // The AI rewrites the saved line, so unsaved edits go up first.
      if (dirty) await saveDraft();
      return videoStudioService.rewriteLine(project.id, lineId, instruction);
    },
    onSuccess: (line, { lineId }) => {
      // Kept as an unsaved edit: Save (or Approve) stores it with the rest.
      change((s) => ({
        ...s,
        lines: s.lines.map((l) => (l.id === lineId ? { ...l, text: line.text, estSeconds: lineSeconds(line.text) } : l)),
      }));
    },
    onError: fail,
    onSettled: () => setRewritingId(null),
  });

  const working = generate.isPending || save.isPending || approve.isPending || rewrite.isPending;

  // ---------------- No script yet ----------------
  if (!draft) {
    return (
      <Card withBorder radius="md" p="xl">
        <Stack gap="sm" align="center" ta="center">
          <IconSparkles size={28} />
          <Title order={4}>{t('webStudio.script.emptyTitle')}</Title>
          <Text size="sm" c="dimmed" maw={480}>{t('webStudio.script.emptyBody')}</Text>
          <Button leftSection={<IconSparkles size={16} />} loading={generate.isPending} onClick={() => generate.mutate()}>
            {t('webStudio.script.write')}
          </Button>
          {config.dryRun && <Text size="xs" c="dimmed">{t('webStudio.dryRun.note')}</Text>}
        </Stack>
      </Card>
    );
  }

  const seconds = totalSeconds(draft.lines);
  const target = project.source?.targetSeconds ?? config.settings.targetSeconds;
  const emptyLines = draft.lines.filter((l) => !l.text.trim()).length;
  const longLines = draft.lines.filter((l) => countWords(l.text) > MAX_LINE_WORDS).length;
  const problems: string[] = [];
  if (draft.lines.length < 2) problems.push(t('webStudio.script.issue.tooFew'));
  if (emptyLines) problems.push(t('webStudio.script.issue.empty', { n: emptyLines }));
  if (longLines) problems.push(t('webStudio.script.issue.long', { n: longLines, max: MAX_LINE_WORDS }));
  if (seconds > STUDIO_MAX_TAKE_SECONDS) problems.push(t('webStudio.script.issue.tooLong', { n: Math.round(seconds), max: STUDIO_MAX_TAKE_SECONDS }));
  const lengthColor = seconds > target * 1.25 || seconds < target * 0.6 ? 'warning' : 'success';

  return (
    <Stack gap="md">
      {locked && <Alert color="info" p="xs">{t('webStudio.script.locked')}</Alert>}

      <Card withBorder radius="md" p="md">
        <Stack gap="sm">
          <Group justify="space-between" align="flex-start" wrap="wrap" gap="xs">
            <div>
              <Title order={4}>{t('webStudio.script.title')}</Title>
              <Text size="sm" c="dimmed">{t('webStudio.script.desc')}</Text>
            </div>
            <Group gap={6}>
              <Badge color={lengthColor} variant="light">
                {t('webStudio.script.length', { n: Math.round(seconds), target })}
              </Badge>
              <Badge color="neutral" variant="light">{t('webStudio.script.lines', { n: draft.lines.length })}</Badge>
              {approved && !dirty && <Badge color="success" variant="light">{t('webStudio.script.approvedBadge')}</Badge>}
              {dirty && <Badge color="warning" variant="light">{t('webStudio.script.unsaved')}</Badge>}
            </Group>
          </Group>
          <TextInput
            label={t('webStudio.script.videoTitle')}
            value={draft.title}
            maxLength={80}
            disabled={locked}
            onChange={(e) => {
              const title = e.currentTarget.value;
              change((s) => ({ ...s, title }));
            }}
          />
        </Stack>
      </Card>

      <Stack gap="sm">
        {draft.lines.map((line, i) => {
          const slot = draft.brollSlots.find((b) => b.lineId === line.id);
          const words = countWords(line.text);
          const tooLong = words > MAX_LINE_WORDS;
          const role = i === 0 ? 'hook' : i === draft.lines.length - 1 && i > 0 ? 'cta' : 'body';
          return (
            <Card key={line.id} withBorder radius="md" p="sm">
              <Stack gap="xs">
                <Group justify="space-between" wrap="nowrap" gap="xs">
                  <Group gap={6} wrap="nowrap">
                    <Badge color="neutral" variant="light" circle>{i + 1}</Badge>
                    <Badge color={role === 'body' ? 'neutral' : 'primary'} variant={role === 'body' ? 'outline' : 'light'}>
                      {t(`webStudio.script.role.${role}`)}
                    </Badge>
                    <Text size="xs" c={tooLong ? 'danger' : 'dimmed'}>
                      {t('webStudio.script.lineMeta', { words, seconds: lineSeconds(line.text).toFixed(1) })}
                    </Text>
                  </Group>
                  {!locked && (
                    <Group gap={4} wrap="nowrap">
                      <RewriteLineButton
                        disabled={working || !line.text.trim()}
                        loading={rewritingId === line.id}
                        onRewrite={(instruction) => rewrite.mutate({ lineId: line.id, instruction })}
                      />
                      <ActionIcon
                        variant="subtle"
                        color="neutral"
                        aria-label={t('webStudio.script.moveUp')}
                        disabled={working || i === 0}
                        onClick={() => moveLine(i, -1)}
                      >
                        <IconArrowUp size={16} />
                      </ActionIcon>
                      <ActionIcon
                        variant="subtle"
                        color="neutral"
                        aria-label={t('webStudio.script.moveDown')}
                        disabled={working || i === draft.lines.length - 1}
                        onClick={() => moveLine(i, 1)}
                      >
                        <IconArrowDown size={16} />
                      </ActionIcon>
                      <ActionIcon
                        variant="subtle"
                        color="danger"
                        aria-label={t('webStudio.script.removeLine')}
                        disabled={working || draft.lines.length <= 1}
                        onClick={() => removeLine(line.id)}
                      >
                        <IconTrash size={16} />
                      </ActionIcon>
                    </Group>
                  )}
                </Group>

                <Textarea
                  aria-label={t('webStudio.script.lineAria', { n: i + 1 })}
                  placeholder={t('webStudio.script.linePlaceholder')}
                  autosize
                  minRows={1}
                  maxRows={5}
                  maxLength={220}
                  value={line.text}
                  disabled={locked || rewritingId === line.id}
                  error={tooLong ? t('webStudio.script.lineTooLong', { max: MAX_LINE_WORDS }) : undefined}
                  onChange={(e) => setLine(line.id, e.currentTarget.value)}
                />

                {slot ? (
                  <Card radius="sm" p="xs" bg="var(--mantine-color-default-hover)">
                    <Stack gap="xs">
                      <Group gap={6}>
                        <IconMovie size={14} />
                        <Text size="xs" fw={600}>{t('webStudio.script.broll')}</Text>
                      </Group>
                      <SimpleGrid cols={{ base: 1, sm: PRODUCT_KINDS.includes(slot.kind) ? 2 : 1 }} spacing="xs">
                        <Select
                          size="xs"
                          aria-label={t('webStudio.script.brollKind')}
                          allowDeselect={false}
                          disabled={locked}
                          value={slot.kind}
                          onChange={(v) => v && setSlot(line.id, { kind: v as StudioBrollKind, tool: null })}
                          data={BROLL_KINDS.map((k) => ({ value: k, label: t(`webStudio.broll.${k}`) }))}
                        />
                        {PRODUCT_KINDS.includes(slot.kind) && (
                          <Select
                            size="xs"
                            aria-label={t('webStudio.script.brollProduct')}
                            placeholder={t('webStudio.script.brollProductPlaceholder')}
                            searchable
                            clearable
                            disabled={locked}
                            value={slot.productId ?? null}
                            onChange={(v) => setSlot(line.id, { productId: v })}
                            data={productData}
                          />
                        )}
                      </SimpleGrid>
                      <TextInput
                        size="xs"
                        aria-label={t('webStudio.script.brollDescription')}
                        placeholder={t('webStudio.script.brollDescriptionPlaceholder')}
                        maxLength={300}
                        disabled={locked}
                        value={slot.description}
                        onChange={(e) => setSlot(line.id, { description: e.currentTarget.value })}
                      />
                      {(slot.kind === 'ai_video' || slot.kind === 'ai_image' || !!slot.tool) && (
                        <StudioDefaultToolSelect
                          label={t('webStudioBuild.sceneOwnTool')}
                          description={t('webStudioBuild.sceneOwnToolHelp')}
                          tools={sceneTools}
                          value={slot.tool || STUDIO_TOOL_AUTO}
                          disabled={locked}
                          onChange={(toolId) => {
                            if (toolId === STUDIO_TOOL_AUTO) return setSlot(line.id, { tool: null });
                            const kind = toolKindOf(toolId);
                            setSlot(line.id, { tool: toolId, ...(kind ? { kind } : {}) });
                          }}
                        />
                      )}
                      {slot.kind === 'ai_video' && !config.settings.broll.aiVideo && !slot.tool?.startsWith('flow:') && (
                        <Text size="xs" c="dimmed">{t('webStudio.script.aiVideoOff')}</Text>
                      )}
                      {slot.kind === 'ai_video' && config.settings.broll.aiVideo && (
                        <Text size="xs" c="dimmed">{t('webStudio.script.aiVideoCost')}</Text>
                      )}
                      {slot.kind === 'ai_image' && !config.settings.broll.aiImages && (
                        <Text size="xs" c="dimmed">{t('webStudio.script.aiImagesOff')}</Text>
                      )}
                    </Stack>
                  </Card>
                ) : null}
                {!locked && (
                  <Group gap="xs">
                    {!slot && (
                      <Button
                        size="compact-xs"
                        variant="subtle"
                        leftSection={<IconMovie size={13} />}
                        onClick={() => setSlot(line.id, {})}
                      >
                        {t('webStudio.script.addBroll')}
                      </Button>
                    )}
                    <Button
                      size="compact-xs"
                      variant="subtle"
                      color="neutral"
                      leftSection={<IconPlus size={13} />}
                      disabled={draft.lines.length >= MAX_LINES}
                      onClick={() => addLine(i)}
                    >
                      {t('webStudio.script.addLineBelow')}
                    </Button>
                  </Group>
                )}
              </Stack>
            </Card>
          );
        })}
      </Stack>

      <Card withBorder radius="md" p="md">
        <Stack gap="sm">
          <Text fw={600}>{t('webStudio.script.postText')}</Text>
          <Text size="xs" c="dimmed">{t('webStudio.script.hookNote', { hook: draft.lines[0]?.text.trim() || '—' })}</Text>
          <TextInput
            label={t('webStudio.script.cta')}
            description={t('webStudio.script.ctaHelp')}
            maxLength={160}
            disabled={locked}
            value={draft.cta}
            onChange={(e) => {
              const cta = e.currentTarget.value;
              change((s) => ({ ...s, cta }));
            }}
          />
          <TagsInput
            label={t('webStudio.script.hashtags')}
            description={t('webStudio.script.hashtagsHelp', { max: MAX_HASHTAGS })}
            placeholder={t('webStudio.script.hashtagsPlaceholder')}
            maxTags={MAX_HASHTAGS}
            splitChars={[',', ' ']}
            disabled={locked}
            value={draft.hashtags}
            onChange={(tags) =>
              change((s) => ({
                ...s,
                hashtags: [...new Set(tags.map((x) => x.trim().replace(/^#+/, '')).filter(Boolean))].slice(0, MAX_HASHTAGS),
              }))
            }
          />
        </Stack>
      </Card>

      {problems.length > 0 && (
        <Alert color="warning" title={t('webStudio.script.issue.title')} p="sm">
          <Stack gap={2}>
            {problems.map((p) => (
              <Text key={p} size="sm">• {p}</Text>
            ))}
          </Stack>
        </Alert>
      )}

      {!locked && (
        <Group justify="space-between" wrap="wrap" gap="sm">
          <Button
            variant="default"
            leftSection={<IconRefresh size={16} />}
            loading={generate.isPending}
            disabled={working && !generate.isPending}
            onClick={() => {
              void askConfirm(t('webStudio.script.rewriteAllConfirm')).then((ok) => ok && generate.mutate());
            }}
          >
            {t('webStudio.script.rewriteAll')}
          </Button>
          <Group gap="sm">
            <Button
              variant="light"
              loading={save.isPending}
              disabled={!dirty || (working && !save.isPending)}
              onClick={() => save.mutate()}
            >
              {t('webStudio.script.save')}
            </Button>
            <Button
              leftSection={<IconCheck size={16} />}
              loading={approve.isPending}
              disabled={problems.length > 0 || (working && !approve.isPending) || (approved && !dirty)}
              onClick={() => approve.mutate()}
            >
              {approved ? t('webStudio.script.approveAgain') : t('webStudio.script.approve')}
            </Button>
          </Group>
        </Group>
      )}
    </Stack>
  );
}
