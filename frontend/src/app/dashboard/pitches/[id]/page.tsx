'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import { useEffect, useMemo, useState } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Card,
  Center,
  Code,
  ColorInput,
  FileButton,
  Group,
  Loader,
  Modal,
  Select,
  SegmentedControl,
  SimpleGrid,
  Stack,
  Tabs,
  Text,
  TextInput,
  Textarea,
  Title,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  IconArrowDown,
  IconArrowLeft,
  IconArrowUp,
  IconCopy,
  IconEdit,
  IconExternalLink,
  IconEye,
  IconEyeOff,
  IconTrash,
  IconUpload,
} from '@tabler/icons-react';
import {
  PITCHES_KEY,
  PitchService,
  pitchKey,
  type Pitch,
  type PitchBlock,
  type PitchBlockCatalog,
  type PitchField,
  type PitchStatus,
} from '@/services/pitch.service';
import { PitchView } from '@/components/pitch/PitchView';
import { STATUS_COLOR, copyPitchLink } from '@/components/pitch/pitch-ui';
import { PitchFieldsForm } from '@/components/pitch/PitchBlockForm';
import { PitchLeadLink } from '@/components/pitch/PitchLeadLink';
import { PitchHtmlFrame } from '@/components/pitch/PitchHtmlFrame';
import { PitchAnalyticsPanel } from '@/components/pitch/PitchAnalyticsPanel';
import { PitchAiPrompts } from '@/components/pitch/PitchAiPrompts';
import { useT } from '@/i18n/app';
import { useMcpHintsTab } from '@/components/mcp-hints/currentTab';

type Draft = Pick<Pitch, 'title' | 'clientName' | 'businessType' | 'status' | 'theme' | 'blocks' | 'leadId' | 'html'>;

const MAX_HTML = 3 * 1024 * 1024;

const toDraft = (p: Pitch): Draft => ({
  title: p.title,
  clientName: p.clientName,
  businessType: p.businessType,
  status: p.status,
  theme: p.theme ?? {},
  blocks: p.blocks ?? [],
  leadId: p.leadId ?? null,
  html: p.html ?? null,
});

/** One line per field of a block type, for the JSON editor help. */
function fieldHelp(fields: Record<string, PitchField>, pad = ''): string[] {
  return Object.entries(fields).flatMap(([name, f]) => {
    const kind =
      f.k === 'str' ? `text ≤${f.max}`
      : f.k === 'num' ? 'number'
      : f.k === 'bool' ? 'true/false'
      : f.k === 'enum' ? f.values.join(' | ')
      : f.k === 'href' ? '#blockId or https://…'
      : f.k === 'strs' ? `[text, …] ≤${f.items}`
      : f.k === 'rows' ? `[[cell, …], …] ≤${f.rows}`
      : `[{…}] ≤${f.items}`;
    const line = `${pad}${name} (${kind}) — ${f.hint}`;
    return f.k === 'list' ? [line, ...fieldHelp(f.fields, `${pad}    `)] : [line];
  });
}

function blockTitle(b: PitchBlock): string {
  const title = typeof b.title === 'string' ? b.title : '';
  return title || (typeof b.nav === 'string' ? b.nav : '') || b.id;
}

function BlockModal({
  block,
  catalog,
  onSave,
  onClose,
}: {
  block: PitchBlock;
  catalog: PitchBlockCatalog | undefined;
  onSave: (b: PitchBlock) => void;
  onClose: () => void;
}) {
  const { t } = useT();
  const def = catalog?.types[block.type];
  const [mode, setMode] = useState<'form' | 'json'>(def ? 'form' : 'json');
  const [value, setValue] = useState<PitchBlock>(block);
  const [text, setText] = useState('');
  const [error, setError] = useState('');

  /** The JSON box parsed back into a block, or null (error shown). */
  const fromJson = (): PitchBlock | null => {
    try {
      const parsed = JSON.parse(text);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('object');
      return { ...parsed, id: block.id, type: block.type };
    } catch {
      setError(t('webPitch.editor.badJson'));
      return null;
    }
  };

  return (
    <Modal opened onClose={onClose} title={t('webPitch.editor.editBlock', { id: block.id })} size="xl">
      <Stack>
        {def && <Text size="sm" c="dimmed">{def.use}</Text>}
        <SegmentedControl
          value={mode}
          onChange={(m) => {
            if (m === 'json') {
              setText(JSON.stringify(value, null, 2));
              setError('');
              setMode('json');
            } else {
              const parsed = fromJson();
              if (parsed) {
                setValue(parsed);
                setMode('form');
              }
            }
          }}
          data={[
            { value: 'form', label: t('webPitch.form.modeForm'), disabled: !def },
            { value: 'json', label: t('webPitch.form.modeJson') },
          ]}
          style={{ alignSelf: 'flex-start' }}
        />
        {mode === 'form' && def && catalog ? (
          <PitchFieldsForm
            fields={{ ...catalog.common, ...def.fields }}
            value={value}
            onChange={(v) => setValue({ ...v, id: block.id, type: block.type } as PitchBlock)}
          />
        ) : (
          <>
            <Text size="sm" c="dimmed">{t('webPitch.editor.jsonHelp')}</Text>
            <Textarea
              value={text}
              onChange={(e) => {
                setText(e.currentTarget.value);
                setError('');
              }}
              autosize
              minRows={14}
              maxRows={28}
              styles={{ input: { fontFamily: 'var(--font-family-mono)', fontSize: 13 } }}
              aria-label={t('webPitch.editor.editBlock', { id: block.id })}
              error={error || undefined}
            />
            {def && catalog && (
              <details>
                <summary><Text span size="sm" fw={600}>{t('webPitch.editor.fieldsOf', { type: block.type })}</Text></summary>
                <Code block mt="xs">{fieldHelp({ ...catalog.common, ...def.fields }).join('\n')}</Code>
              </details>
            )}
          </>
        )}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>{t('webPitch.common.cancel')}</Button>
          <Button
            onClick={() => {
              const next = mode === 'json' ? fromJson() : value;
              if (next) onSave(next);
            }}
          >
            {t('webPitch.editor.applyBlock')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

export default function PitchEditorPage() {
  const { t } = useT();
  const router = useRouter();
  const qc = useQueryClient();
  const { id } = useParams<{ id: string }>();
  const params = useSearchParams();
  const [tab, setTab] = useState<string | null>(['preview', 'stats'].includes(params.get('tab') ?? '') ? params.get('tab') : 'edit');
  useMcpHintsTab(tab);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [dirty, setDirty] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [addType, setAddType] = useState<string | null>(null);

  const pitch = useQuery({ queryKey: pitchKey(id), queryFn: () => PitchService.get(id) });
  const types = useQuery({ queryKey: ['pitches', 'block-types'], queryFn: PitchService.blockTypes, staleTime: Infinity });

  useEffect(() => {
    if (pitch.data && !dirty) setDraft(toDraft(pitch.data));
  }, [pitch.data, dirty]);

  const change = (patch: Partial<Draft>) => {
    setDraft((d) => (d ? { ...d, ...patch } : d));
    setDirty(true);
  };
  const setBlocks = (fn: (blocks: PitchBlock[]) => PitchBlock[]) => change({ blocks: fn(draft?.blocks ?? []) });

  const save = useMutation({
    mutationFn: (d: Draft) => {
      if (d.html !== null && !d.html.trim()) throw new Error(t('webPitch.page.emptyHtml'));
      if (d.html && new Blob([d.html]).size > MAX_HTML) throw new Error(t('webPitch.page.tooBig'));
      return PitchService.update(id, d);
    },
    onSuccess: (p) => {
      qc.setQueryData(pitchKey(id), p);
      qc.invalidateQueries({ queryKey: PITCHES_KEY });
      setDraft(toDraft(p));
      setDirty(false);
      notifications.show({ message: t('webPitch.editor.saved'), color: 'teal' });
    },
    onError: (e: Error) => notifications.show({ message: e.message, color: 'red' }),
  });

  const typeOptions = useMemo(
    () => Object.entries(types.data?.types ?? {}).map(([value, def]) => ({ value, label: `${value} — ${def.use}` })),
    [types.data],
  );

  if (pitch.isLoading || !draft) {
    return pitch.isError ? <Alert color="red">{t('webPitch.editor.loadFailed')}</Alert> : <Center p="xl"><Loader /></Center>;
  }
  const p = pitch.data!;
  const editingBlock = draft.blocks.find((b) => b.id === editing) ?? null;
  const isHtml = draft.html !== null;

  const addBlock = (type: string) => {
    const used = new Set(draft.blocks.map((b) => b.id));
    let n = 1;
    while (used.has(`${type}-${n}`)) n++;
    setBlocks((bs) => [...bs, { id: `${type}-${n}`, type, title: '' }]);
    setEditing(`${type}-${n}`);
  };
  const move = (i: number, by: number) =>
    setBlocks((bs) => {
      const next = [...bs];
      const [b] = next.splice(i, 1);
      next.splice(i + by, 0, b);
      return next;
    });

  return (
    <Stack gap="md">
      <Group justify="space-between" wrap="wrap">
        <Group gap="xs" wrap="nowrap">
          <ActionIcon variant="subtle" onClick={() => router.push('/dashboard/pitches')} aria-label={t('webPitch.editor.back')}>
            <IconArrowLeft size={18} />
          </ActionIcon>
          <div>
            <Title order={3}>{draft.title}</Title>
            <Group gap={6}>
              <Badge color={STATUS_COLOR[p.status]} variant="light">{t(`webPitch.status.${p.status}`)}</Badge>
              <Text size="sm" c="dimmed">
                {p.viewCount ? t('webPitch.list.opens', { n: p.viewCount }) : t('webPitch.list.notOpened')}
              </Text>
            </Group>
          </div>
        </Group>
        <Group gap="xs">
          <Button variant="default" leftSection={<IconCopy size={16} />} onClick={() => copyPitchLink(p.url, t('webPitch.common.linkCopied'))}>
            {t('webPitch.common.copyLink')}
          </Button>
          <Tooltip label={t('webPitch.editor.notLiveHint')} disabled={p.status === 'live'}>
            <Button variant="default" component="a" href={p.url} target="_blank" rel="noopener noreferrer" leftSection={<IconExternalLink size={16} />} disabled={p.status !== 'live'}>
              {t('webPitch.common.openLink')}
            </Button>
          </Tooltip>
          <Button onClick={() => save.mutate(draft)} loading={save.isPending} disabled={!dirty}>
            {t('webPitch.editor.save')}
          </Button>
        </Group>
      </Group>

      {p.status !== 'live' && <Alert color="gray">{t('webPitch.editor.notLive')}</Alert>}

      <Tabs value={tab} onChange={setTab}>
        <Tabs.List>
          <Tabs.Tab value="edit">{t('webPitch.editor.tabEdit')}</Tabs.Tab>
          <Tabs.Tab value="preview">{t('webPitch.editor.tabPreview')}</Tabs.Tab>
          <Tabs.Tab value="stats">{t('webPitch.editor.tabStats')}</Tabs.Tab>
        </Tabs.List>

        <Tabs.Panel value="edit" pt="md">
          <Stack gap="md">
            <Card withBorder>
              <SimpleGrid cols={{ base: 1, sm: 2 }}>
                <TextInput label={t('webPitch.field.clientName')} value={draft.clientName} onChange={(e) => change({ clientName: e.currentTarget.value })} required />
                <TextInput label={t('webPitch.field.title')} value={draft.title} onChange={(e) => change({ title: e.currentTarget.value })} required />
                <TextInput
                  label={t('webPitch.field.businessType')}
                  placeholder={t('webPitch.field.businessTypePlaceholder')}
                  value={draft.businessType ?? ''}
                  onChange={(e) => change({ businessType: e.currentTarget.value || null })}
                />
                <Select
                  label={t('webPitch.field.status')}
                  description={t('webPitch.field.statusHint')}
                  value={draft.status}
                  onChange={(v) => v && change({ status: v as PitchStatus })}
                  allowDeselect={false}
                  data={(['draft', 'live', 'archived'] as const).map((s) => ({ value: s, label: t(`webPitch.status.${s}`) }))}
                />
                <ColorInput
                  label={t('webPitch.field.accent')}
                  description={t('webPitch.field.accentHint')}
                  value={draft.theme.accent ?? ''}
                  onChange={(v) => change({ theme: { ...draft.theme, accent: v || undefined } })}
                  format="hex"
                />
                <PitchLeadLink value={draft.leadId} onChange={(leadId) => change({ leadId })} />
              </SimpleGrid>
            </Card>

            <Group justify="space-between" wrap="wrap">
              <Title order={4}>{t('webPitch.page.title')}</Title>
              <SegmentedControl
                value={isHtml ? 'html' : 'blocks'}
                onChange={async (m) => {
                  if (m === 'html') change({ html: draft.html ?? '' });
                  else if (!draft.html?.trim() || (await askConfirm(t('webPitch.page.toBlocksConfirm'), { danger: true }))) change({ html: null });
                }}
                data={[
                  { value: 'html', label: t('webPitch.page.modeHtml') },
                  { value: 'blocks', label: t('webPitch.page.modeBlocks') },
                ]}
              />
            </Group>

            {isHtml ? (
              <Card withBorder>
                <Stack gap="xs">
                  <Text size="sm" c="dimmed">{t('webPitch.page.htmlHint')}</Text>
                  <Textarea
                    aria-label={t('webPitch.page.htmlLabel')}
                    value={draft.html ?? ''}
                    onChange={(e) => change({ html: e.currentTarget.value })}
                    autosize
                    minRows={10}
                    maxRows={28}
                    spellCheck={false}
                    placeholder="<!doctype html>…"
                    styles={{ input: { fontFamily: 'var(--font-family-mono)', fontSize: 12 } }}
                  />
                  <Group justify="space-between">
                    <FileButton
                      accept="text/html,.html,.htm"
                      onChange={(f) => {
                        if (!f) return;
                        if (f.size > MAX_HTML) {
                          notifications.show({ message: t('webPitch.page.tooBig'), color: 'red' });
                          return;
                        }
                        f.text().then((html) => change({ html }));
                      }}
                    >
                      {(props) => (
                        <Button {...props} variant="light" size="xs" leftSection={<IconUpload size={14} />}>
                          {t('webPitch.page.upload')}
                        </Button>
                      )}
                    </FileButton>
                    <Text size="xs" c="dimmed">{t('webPitch.page.size', { kb: Math.ceil(new Blob([draft.html ?? '']).size / 1024) })}</Text>
                  </Group>
                </Stack>
              </Card>
            ) : (<>
            <Group justify="space-between" wrap="wrap">
              <Title order={5}>{t('webPitch.editor.blocks', { n: draft.blocks.length })}</Title>
              <Group gap="xs">
                <Select
                  placeholder={t('webPitch.editor.addBlock')}
                  aria-label={t('webPitch.editor.addBlock')}
                  data={typeOptions}
                  value={addType}
                  onChange={(v) => {
                    setAddType(null);
                    if (v) addBlock(v);
                  }}
                  w={320}
                  searchable
                />
              </Group>
            </Group>

            {draft.blocks.length === 0 ? (
              <Alert color="gray">{t('webPitch.editor.noBlocks')}</Alert>
            ) : (
              <Stack gap="xs">
                {draft.blocks.map((b, i) => (
                  <Card key={b.id} withBorder padding="sm" opacity={b.hidden ? 0.55 : 1}>
                    <Group justify="space-between" wrap="nowrap">
                      <Group gap="sm" wrap="nowrap" style={{ minWidth: 0 }}>
                        <Badge variant="light">{b.type}</Badge>
                        <div style={{ minWidth: 0 }}>
                          <Text fw={600} truncate>{blockTitle(b)}</Text>
                          <Text size="xs" c="dimmed">#{b.id}{typeof b.nav === 'string' && b.nav ? ` · ${t('webPitch.editor.inMenu', { label: b.nav })}` : ''}</Text>
                        </div>
                      </Group>
                      <Group gap={2} wrap="nowrap">
                        <ActionIcon variant="subtle" disabled={i === 0} onClick={() => move(i, -1)} aria-label={t('webPitch.editor.moveUp')}><IconArrowUp size={16} /></ActionIcon>
                        <ActionIcon variant="subtle" disabled={i === draft.blocks.length - 1} onClick={() => move(i, 1)} aria-label={t('webPitch.editor.moveDown')}><IconArrowDown size={16} /></ActionIcon>
                        <ActionIcon
                          variant="subtle"
                          onClick={() => setBlocks((bs) => bs.map((x) => (x.id === b.id ? { ...x, hidden: !x.hidden } : x)))}
                          aria-label={b.hidden ? t('webPitch.editor.show') : t('webPitch.editor.hide')}
                        >
                          {b.hidden ? <IconEyeOff size={16} /> : <IconEye size={16} />}
                        </ActionIcon>
                        <ActionIcon variant="subtle" onClick={() => setEditing(b.id)} aria-label={t('webPitch.editor.edit')}><IconEdit size={16} /></ActionIcon>
                        <ActionIcon
                          variant="subtle"
                          color="red"
                          onClick={async () => {
                            if (await askConfirm(t('webPitch.editor.removeConfirm', { name: blockTitle(b) }), { danger: true })) setBlocks((bs) => bs.filter((x) => x.id !== b.id));
                          }}
                          aria-label={t('webPitch.editor.remove')}
                        >
                          <IconTrash size={16} />
                        </ActionIcon>
                      </Group>
                    </Group>
                  </Card>
                ))}
              </Stack>
            )}
            </>)}
            <PitchAiPrompts pitch={{ id, title: p.title, clientName: p.clientName, businessType: p.businessType }} />
          </Stack>
        </Tabs.Panel>

        <Tabs.Panel value="preview" pt="md">
          <div style={{ border: '1px solid var(--color-border-default)', borderRadius: 8, overflow: 'hidden', height: isHtml ? '78vh' : undefined }}>
            {isHtml ? (
              <PitchHtmlFrame html={draft.html ?? ''} title={draft.title} />
            ) : (
              <PitchView title={draft.title} clientName={draft.clientName} from={p.from} theme={draft.theme} blocks={draft.blocks} />
            )}
          </div>
        </Tabs.Panel>

        <Tabs.Panel value="stats" pt="md">
          {tab === 'stats' && <PitchAnalyticsPanel pitchId={id} />}
        </Tabs.Panel>
      </Tabs>

      {editingBlock && (
        <BlockModal
          block={editingBlock}
          catalog={types.data}
          onClose={() => setEditing(null)}
          onSave={(nb) => {
            setBlocks((bs) => bs.map((x) => (x.id === nb.id ? nb : x)));
            setEditing(null);
          }}
        />
      )}
    </Stack>
  );
}
