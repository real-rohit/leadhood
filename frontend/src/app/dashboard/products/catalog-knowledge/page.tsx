'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Alert,
  Badge,
  Button,
  Card,
  Drawer,
  Group,
  Loader,
  MultiSelect,
  SegmentedControl,
  Select,
  Stack,
  Switch,
  Table,
  Tabs,
  Text,
  TextInput,
  Textarea,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IconInfoCircle } from '@tabler/icons-react';
import api, { readableApiErrorMessage } from '@/utils/api';
import { usePermissions } from '@/hooks/usePermissions';
import { Permission } from '@/utils/permissions';
import { useT } from '@/i18n/app';
import {
  CATALOG_KNOWLEDGE_QUERY_KEY as KEY,
  CatalogKnowledgeService as Ck,
  type CkAlias,
  type CkAnswerMode,
  type CkEntry,
  type CkFitRule,
  type CkKind,
  type CkList,
  type CkLookup,
  type CkStatus,
  type CkTargetKind,
} from '@/services/catalog-knowledge.service';

type Filter = CkStatus | 'all';
const STATUS_COLOR: Record<CkStatus, string> = { draft: 'warning', approved: 'success', rejected: 'neutral' };
const VERDICT_COLOR = { suits: 'success', suits_with_care: 'warning', not_suited: 'danger' } as const;
const ANSWER_MODES: CkAnswerMode[] = ['do_not_have', 'do_not_have_offer_substitute', 'can_source'];
const TARGET_KINDS: CkTargetKind[] = ['variety', 'product', 'category', 'not_stocked'];
const FORMS = ['spelling', 'hinglish', 'sound_alike', 'trade_name', 'other'] as const;
const VERDICTS = ['suits', 'suits_with_care', 'not_suited'] as const;

const varietyName = (productName: string) => productName.split(' (')[0].trim();
const byFilter = <T extends { status: CkStatus }>(rows: T[], f: Filter) => (f === 'all' ? rows : rows.filter((r) => r.status === f));

/** Product picker: searches live products of this business by name. */
function useProductOptions(search: string, selected: Array<{ id: string; name: string }>) {
  const [q, setQ] = useState(search);
  useEffect(() => {
    const h = setTimeout(() => setQ(search), 250);
    return () => clearTimeout(h);
  }, [search]);
  const found = useQuery({ queryKey: [...KEY, 'products', q], queryFn: () => Ck.products(q), staleTime: 60_000 });
  return useMemo(() => {
    const map = new Map<string, { value: string; label: string; varietyKey: string | null }>();
    for (const p of selected) map.set(p.id, { value: p.id, label: p.name, varietyKey: null });
    for (const p of found.data || []) map.set(p.id, { value: p.id, label: p.name, varietyKey: p.varietyKey });
    return [...map.values()];
  }, [found.data, selected]);
}

/**
 * Products → What we do not stock and what customers call things (chat brain v3, D2).
 * Names the business does not stock (and how the AI answers them), other names and spellings,
 * and fit rules. Drafts never reach the AI; the owner or an admin approves.
 */
export default function CatalogKnowledgePage() {
  const { t } = useT();
  const router = useRouter();
  const qc = useQueryClient();
  const { hasPermission } = usePermissions();
  const canManage = hasPermission(Permission.MANAGE_PRODUCTS);
  const [tab, setTab] = useState<string | null>('entries');
  const [filter, setFilter] = useState<Filter>('draft');
  const [editing, setEditing] = useState<{ kind: CkKind; row: any | null } | null>(null);

  const list = useQuery({ queryKey: [...KEY, 'list'], queryFn: Ck.list });
  const refresh = () => qc.invalidateQueries({ queryKey: KEY });
  const onError = (err: unknown) => notifications.show({ color: 'danger', message: readableApiErrorMessage(err) });

  const review = useMutation({
    mutationFn: (v: { kind: CkKind; id: string; decision: 'approve' | 'reject' | 'draft' }) => Ck.review(v.kind, v.id, v.decision),
    onSuccess: refresh,
    onError,
  });
  const remove = useMutation({
    mutationFn: (v: { kind: CkKind; id: string }) => Ck.remove(v.kind, v.id),
    onSuccess: refresh,
    onError,
  });
  const drafts = useMutation({
    mutationFn: Ck.draftFromMisses,
    onSuccess: (r) => {
      notifications.show({ color: 'success', message: t('webCatalogKnowledge.draftsMade', { n: r.created.length }) });
      refresh();
    },
    onError,
  });

  if (list.isLoading)
    return (
      <Group gap="sm" p="md">
        <Loader size="sm" />
        <Text c="dimmed">{t('app.loading')}</Text>
      </Group>
    );
  if (list.isError || !list.data)
    return (
      <Alert color="danger" title={t('webCatalogKnowledge.loadError')}>
        <Button size="xs" variant="light" onClick={() => list.refetch()}>
          {t('app.tryAgain')}
        </Button>
      </Alert>
    );

  const data: CkList = list.data;
  const canApprove = data.canApprove;
  const draftCount = [...data.entries, ...data.aliases, ...data.fitRules].filter((r) => r.status === 'draft').length;

  const actions = (kind: CkKind, row: { id: string; status: CkStatus }) => (
    <Group gap={4} wrap="nowrap" justify="flex-end">
      {canApprove && row.status !== 'approved' && (
        <Button size="xs" variant="light" color="success" loading={review.isPending && review.variables?.id === row.id}
          onClick={() => review.mutate({ kind, id: row.id, decision: 'approve' })}>
          {t('webCatalogKnowledge.approve')}
        </Button>
      )}
      {canApprove && row.status !== 'rejected' && (
        <Button size="xs" variant="subtle" color="neutral" onClick={() => review.mutate({ kind, id: row.id, decision: 'reject' })}>
          {t('webCatalogKnowledge.reject')}
        </Button>
      )}
      {canManage && (
        <Button size="xs" variant="subtle" color="neutral" onClick={() => setEditing({ kind, row })}>
          {t('webCatalogKnowledge.edit')}
        </Button>
      )}
      {canManage && (row.status !== 'approved' || canApprove) && (
        <Button size="xs" variant="subtle" color="danger"
          onClick={() => window.confirm(t('webCatalogKnowledge.deleteConfirm')) && remove.mutate({ kind, id: row.id })}>
          {t('webCatalogKnowledge.delete')}
        </Button>
      )}
    </Group>
  );
  const standing = (r: { status: CkStatus; source: CkEntry["source"] }) => (
    <Group gap={4} wrap="nowrap">
      <Badge size="sm" variant="light" color={STATUS_COLOR[r.status]}>{t(`webCatalogKnowledge.status.${r.status}`)}</Badge>
      <Text size="xs" c="dimmed">{t(`webCatalogKnowledge.source.${r.source}`)}</Text>
    </Group>
  );
  const empty = <Text size="sm" c="dimmed" p="md">{t('webCatalogKnowledge.empty')}</Text>;

  const entries = byFilter(data.entries, filter);
  const aliases = byFilter(data.aliases, filter);
  const fitRules = byFilter(data.fitRules, filter);
  const aliasMeaning = (a: CkAlias) =>
    a.targetKind === 'product' ? data.productNames[a.targetProductId || ''] || '—'
      : a.targetKind === 'variety' ? a.targetVarietyName || a.targetVarietyKey || '—'
        : a.targetKind === 'not_stocked' ? `${t('webCatalogKnowledge.notStocked')}: ${data.entryNames[a.targetEntryId || ''] || '—'}`
          : t('webCatalogKnowledge.target.category');

  return (
    <Stack gap="lg">
      <Group>
        <Button variant="subtle" color="neutral" onClick={() => router.push('/dashboard/products')}>
          {t('webMore.products.backToProducts')}
        </Button>
      </Group>
      <Group justify="space-between" align="flex-end">
        <div style={{ maxWidth: 720 }}>
          <Title order={2}>{t('webCatalogKnowledge.title')}</Title>
          <Text size="sm" c="dimmed">{t('webCatalogKnowledge.intro')}</Text>
        </div>
        {canManage && (
          <Button variant="default" loading={drafts.isPending} onClick={() => drafts.mutate()}>
            {t('webCatalogKnowledge.draftFromMisses')}
          </Button>
        )}
      </Group>

      {draftCount > 0 && (
        <Alert color="warning" icon={<IconInfoCircle size={18} />}>
          {canApprove ? t('webCatalogKnowledge.draftsWaiting', { n: draftCount }) : t('webCatalogKnowledge.draftsWaitingOwner', { n: draftCount })}
        </Alert>
      )}

      <Tabs value={tab} onChange={setTab}>
        <Tabs.List>
          <Tabs.Tab value="entries">{t('webCatalogKnowledge.tab.entries')} ({data.entries.length})</Tabs.Tab>
          <Tabs.Tab value="aliases">{t('webCatalogKnowledge.tab.aliases')} ({data.aliases.length})</Tabs.Tab>
          <Tabs.Tab value="fit">{t('webCatalogKnowledge.tab.fit')} ({data.fitRules.length})</Tabs.Tab>
          <Tabs.Tab value="test">{t('webCatalogKnowledge.tab.test')}</Tabs.Tab>
        </Tabs.List>
      </Tabs>

      {tab !== 'test' && (
        <Group justify="space-between">
          <SegmentedControl
            value={filter}
            onChange={(v) => setFilter(v as Filter)}
            data={(['draft', 'approved', 'rejected', 'all'] as Filter[]).map((f) => ({ value: f, label: t(`webCatalogKnowledge.filter.${f}`) }))}
          />
          {canManage && (
            <Button onClick={() => setEditing({ kind: tab === 'aliases' ? 'alias' : tab === 'fit' ? 'fit_rule' : 'entry', row: null })}>
              {t(tab === 'aliases' ? 'webCatalogKnowledge.addAlias' : tab === 'fit' ? 'webCatalogKnowledge.addFit' : 'webCatalogKnowledge.addEntry')}
            </Button>
          )}
        </Group>
      )}

      {tab === 'entries' && (
        <Card withBorder radius="md" padding={0}>
          {entries.length === 0 ? empty : (
            <Table verticalSpacing="sm" highlightOnHover>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('webCatalogKnowledge.col.name')}</Table.Th>
                  <Table.Th>{t('webCatalogKnowledge.col.answer')}</Table.Th>
                  <Table.Th>{t('webCatalogKnowledge.col.asked')}</Table.Th>
                  <Table.Th>{t('webCatalogKnowledge.col.standing')}</Table.Th>
                  <Table.Th />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {entries.map((e: CkEntry) => (
                  <Table.Tr key={e.id}>
                    <Table.Td maw={340}>
                      <Text fw={600}>{e.name}</Text>
                      {e.whatItIs && <Text size="xs" c="dimmed" lineClamp={2}>{e.whatItIs}</Text>}
                    </Table.Td>
                    <Table.Td maw={360}>
                      <Text size="sm">{t(`webCatalogKnowledge.mode.${e.answerMode}`)}</Text>
                      {(e.substituteProductIds.length > 0 || e.substituteDescription) && (
                        <Text size="xs" c="dimmed" lineClamp={2}>
                          {e.answerMode === 'do_not_have_offer_substitute' ? t('webCatalogKnowledge.substitute') : t('webCatalogKnowledge.suggestedSubstitute')}
                          {': '}
                          {e.substituteProductIds.map((id) => data.productNames[id] || '—').join(', ') || e.substituteDescription}
                        </Text>
                      )}
                    </Table.Td>
                    <Table.Td>
                      {e.evidence?.customers != null ? (
                        <Text size="sm">{t('webCatalogKnowledge.askedBy', { customers: e.evidence.customers, asks: e.evidence.asks ?? 0 })}</Text>
                      ) : <Text size="sm" c="dimmed">—</Text>}
                    </Table.Td>
                    <Table.Td>{standing(e)}</Table.Td>
                    <Table.Td>{actions('entry', e)}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          )}
        </Card>
      )}

      {tab === 'aliases' && (
        <Card withBorder radius="md" padding={0}>
          {aliases.length === 0 ? empty : (
            <Table verticalSpacing="sm" highlightOnHover>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('webCatalogKnowledge.col.customersWrite')}</Table.Th>
                  <Table.Th>{t('webCatalogKnowledge.col.means')}</Table.Th>
                  <Table.Th>{t('webCatalogKnowledge.col.form')}</Table.Th>
                  <Table.Th>{t('webCatalogKnowledge.col.standing')}</Table.Th>
                  <Table.Th />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {aliases.map((a) => (
                  <Table.Tr key={a.id}>
                    <Table.Td><Text fw={600}>{a.alias}</Text></Table.Td>
                    <Table.Td><Text size="sm">{aliasMeaning(a)}</Text></Table.Td>
                    <Table.Td><Text size="sm">{t(`webCatalogKnowledge.form.${a.form}`)}</Text></Table.Td>
                    <Table.Td>{standing(a)}</Table.Td>
                    <Table.Td>{actions('alias', a)}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          )}
        </Card>
      )}

      {tab === 'fit' && (
        <Card withBorder radius="md" padding={0}>
          {fitRules.length === 0 ? empty : (
            <Table verticalSpacing="sm" highlightOnHover>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('webCatalogKnowledge.col.productKind')}</Table.Th>
                  <Table.Th>{t('webCatalogKnowledge.col.use')}</Table.Th>
                  <Table.Th>{t('webCatalogKnowledge.col.verdict')}</Table.Th>
                  <Table.Th>{t('webCatalogKnowledge.col.standing')}</Table.Th>
                  <Table.Th />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {fitRules.map((r: CkFitRule) => (
                  <Table.Tr key={r.id}>
                    <Table.Td><Text fw={600}>{r.productKind}</Text></Table.Td>
                    <Table.Td maw={360}>
                      <Text size="sm">{r.useCase}</Text>
                      {(r.thicknessNote || r.notes) && (
                        <Text size="xs" c="dimmed" lineClamp={2}>{[r.thicknessNote, r.notes].filter(Boolean).join(' · ')}</Text>
                      )}
                    </Table.Td>
                    <Table.Td>
                      <Badge size="sm" variant="light" color={VERDICT_COLOR[r.verdict]}>{t(`webCatalogKnowledge.verdict.${r.verdict}`)}</Badge>
                    </Table.Td>
                    <Table.Td>{standing(r)}</Table.Td>
                    <Table.Td>{actions('fit_rule', r)}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          )}
        </Card>
      )}

      {tab === 'test' && <TestPhrase />}

      <Drawer
        opened={!!editing}
        onClose={() => setEditing(null)}
        position="right"
        size="md"
        title={editing ? t(editing.row ? 'webCatalogKnowledge.editTitle' : 'webCatalogKnowledge.addTitle') : ''}
      >
        {editing?.kind === 'entry' && <EntryForm row={editing.row} productNames={data.productNames} onDone={() => { setEditing(null); refresh(); }} />}
        {editing?.kind === 'alias' && <AliasForm row={editing.row} data={data} onDone={() => { setEditing(null); refresh(); }} />}
        {editing?.kind === 'fit_rule' && <FitForm row={editing.row} onDone={() => { setEditing(null); refresh(); }} />}
      </Drawer>
    </Stack>
  );
}

function useSave<T>(fn: (body: T) => Promise<unknown>, onDone: () => void) {
  const { t } = useT();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      notifications.show({ color: 'success', message: t('webCatalogKnowledge.saved') });
      onDone();
    },
    onError: (err) => notifications.show({ color: 'danger', message: readableApiErrorMessage(err) }),
  });
}

function EntryForm({ row, productNames, onDone }: { row: CkEntry | null; productNames: Record<string, string>; onDone: () => void }) {
  const { t } = useT();
  const [name, setName] = useState(row?.name ?? '');
  const [whatItIs, setWhatItIs] = useState(row?.whatItIs ?? '');
  const [mode, setMode] = useState<CkAnswerMode>(row?.answerMode ?? 'do_not_have');
  const [subs, setSubs] = useState<string[]>(row?.substituteProductIds ?? []);
  const [subText, setSubText] = useState(row?.substituteDescription ?? '');
  const [difference, setDifference] = useState(row?.difference ?? '');
  const [search, setSearch] = useState('');
  const selected = useMemo(() => subs.map((id) => ({ id, name: productNames[id] || id })), [subs, productNames]);
  const options = useProductOptions(search, selected);
  const save = useSave(() => Ck.saveEntry(row?.id ?? null, {
    name, whatItIs: whatItIs || null, answerMode: mode, substituteProductIds: subs,
    substituteDescription: subText || null, difference: difference || null,
  }), onDone);
  return (
    <Stack>
      <TextInput label={t('webCatalogKnowledge.f.name')} description={t('webCatalogKnowledge.f.nameHelp')} value={name} onChange={(e) => setName(e.currentTarget.value)} required />
      <Textarea label={t('webCatalogKnowledge.f.whatItIs')} autosize minRows={2} value={whatItIs} onChange={(e) => setWhatItIs(e.currentTarget.value)} />
      <Select
        label={t('webCatalogKnowledge.f.answerMode')}
        value={mode}
        onChange={(v) => v && setMode(v as CkAnswerMode)}
        data={ANSWER_MODES.map((m) => ({ value: m, label: t(`webCatalogKnowledge.mode.${m}`) }))}
        allowDeselect={false}
      />
      <Text size="xs" c="dimmed">{t(`webCatalogKnowledge.modeHelp.${mode}`)}</Text>
      <MultiSelect
        label={t('webCatalogKnowledge.f.substitutes')}
        description={t('webCatalogKnowledge.f.substitutesHelp')}
        data={options}
        value={subs}
        onChange={setSubs}
        searchable
        searchValue={search}
        onSearchChange={setSearch}
        maxValues={5}
        filter={({ options: o }) => o}
        nothingFoundMessage={t('webCatalogKnowledge.noProducts')}
      />
      <TextInput label={t('webCatalogKnowledge.f.substituteText')} value={subText} onChange={(e) => setSubText(e.currentTarget.value)} />
      <Textarea label={t('webCatalogKnowledge.f.difference')} description={t('webCatalogKnowledge.f.differenceHelp')} autosize minRows={2} value={difference} onChange={(e) => setDifference(e.currentTarget.value)} />
      {row?.status === 'approved' && <Text size="xs" c="dimmed">{t('webCatalogKnowledge.editApprovedNote')}</Text>}
      <Button loading={save.isPending} disabled={!name.trim()} onClick={() => save.mutate(undefined as never)}>{t('webCatalogKnowledge.save')}</Button>
    </Stack>
  );
}

function AliasForm({ row, data, onDone }: { row: CkAlias | null; data: CkList; onDone: () => void }) {
  const { t } = useT();
  const [alias, setAlias] = useState(row?.alias ?? '');
  const [kind, setKind] = useState<CkTargetKind>(row?.targetKind ?? 'variety');
  const [productId, setProductId] = useState<string | null>(row?.targetProductId ?? null);
  const [variety, setVariety] = useState<{ key: string; name: string } | null>(
    row?.targetVarietyKey ? { key: row.targetVarietyKey, name: row.targetVarietyName || row.targetVarietyKey } : null,
  );
  const [categoryId, setCategoryId] = useState<string | null>(row?.targetCategoryId ?? null);
  const [entryId, setEntryId] = useState<string | null>(row?.targetEntryId ?? null);
  const [form, setForm] = useState<string>(row?.form ?? 'spelling');
  const [note, setNote] = useState(row?.note ?? '');
  const [search, setSearch] = useState('');
  const selected = useMemo(
    () => (productId ? [{ id: productId, name: data.productNames[productId] || productId }] : []),
    [productId, data.productNames],
  );
  const options = useProductOptions(search, selected);
  const categories = useQuery({
    queryKey: ['categories'],
    queryFn: () => api.get<Array<{ id: string; name: string }>>('/categories'),
    enabled: kind === 'category',
  });
  const varietyOptions = useMemo(() => {
    const m = new Map<string, string>();
    if (variety) m.set(variety.key, variety.name);
    for (const o of options) if (o.varietyKey) m.set(o.varietyKey, varietyName(o.label));
    return [...m.entries()].map(([value, label]) => ({ value, label }));
  }, [options, variety]);
  const save = useSave(() => Ck.saveAlias(row?.id ?? null, {
    alias, targetKind: kind, form: form as CkAlias['form'], note: note || null,
    targetProductId: kind === 'product' ? productId : null,
    targetVarietyKey: kind === 'variety' ? variety?.key ?? null : null,
    targetVarietyName: kind === 'variety' ? variety?.name ?? null : null,
    targetCategoryId: kind === 'category' ? categoryId : null,
    targetEntryId: kind === 'not_stocked' ? entryId : null,
  }), onDone);
  const targetReady =
    (kind === 'product' && productId) || (kind === 'variety' && variety) || (kind === 'category' && categoryId) || (kind === 'not_stocked' && entryId);
  return (
    <Stack>
      <TextInput label={t('webCatalogKnowledge.f.alias')} description={t('webCatalogKnowledge.f.aliasHelp')} value={alias} onChange={(e) => setAlias(e.currentTarget.value)} required />
      <Select
        label={t('webCatalogKnowledge.f.means')}
        value={kind}
        onChange={(v) => v && setKind(v as CkTargetKind)}
        data={TARGET_KINDS.map((k) => ({ value: k, label: t(`webCatalogKnowledge.target.${k}`) }))}
        allowDeselect={false}
      />
      {kind === 'product' && (
        <Select label={t('webCatalogKnowledge.target.product')} data={options} value={productId} onChange={setProductId}
          searchable searchValue={search} onSearchChange={setSearch} filter={({ options: o }) => o} nothingFoundMessage={t('webCatalogKnowledge.noProducts')} />
      )}
      {kind === 'variety' && (
        <Select label={t('webCatalogKnowledge.target.variety')} data={varietyOptions} value={variety?.key ?? null}
          onChange={(v) => setVariety(v ? { key: v, name: varietyOptions.find((o) => o.value === v)?.label || v } : null)}
          searchable searchValue={search} onSearchChange={setSearch} filter={({ options: o }) => o} nothingFoundMessage={t('webCatalogKnowledge.noProducts')} />
      )}
      {kind === 'category' && (
        <Select label={t('webCatalogKnowledge.target.category')} value={categoryId} onChange={setCategoryId}
          data={(categories.data || []).map((c) => ({ value: c.id, label: c.name }))} searchable />
      )}
      {kind === 'not_stocked' && (
        <Select label={t('webCatalogKnowledge.target.not_stocked')} value={entryId} onChange={setEntryId}
          data={data.entries.filter((e) => e.status !== 'rejected').map((e) => ({ value: e.id, label: e.name }))} searchable />
      )}
      <Select label={t('webCatalogKnowledge.col.form')} value={form} onChange={(v) => v && setForm(v)}
        data={FORMS.map((f) => ({ value: f, label: t(`webCatalogKnowledge.form.${f}`) }))} allowDeselect={false} />
      <TextInput label={t('webCatalogKnowledge.f.note')} value={note} onChange={(e) => setNote(e.currentTarget.value)} />
      {row?.status === 'approved' && <Text size="xs" c="dimmed">{t('webCatalogKnowledge.editApprovedNote')}</Text>}
      <Button loading={save.isPending} disabled={!alias.trim() || !targetReady} onClick={() => save.mutate(undefined as never)}>{t('webCatalogKnowledge.save')}</Button>
    </Stack>
  );
}

function FitForm({ row, onDone }: { row: CkFitRule | null; onDone: () => void }) {
  const { t } = useT();
  const [productKind, setProductKind] = useState(row?.productKind ?? '');
  const [useCase, setUseCase] = useState(row?.useCase ?? '');
  const [verdict, setVerdict] = useState<string>(row?.verdict ?? 'suits');
  const [thickness, setThickness] = useState(row?.thicknessNote ?? '');
  const [notes, setNotes] = useState(row?.notes ?? '');
  const save = useSave(() => Ck.saveFitRule(row?.id ?? null, {
    productKind, useCase, verdict: verdict as CkFitRule['verdict'], thicknessNote: thickness || null, notes: notes || null,
  }), onDone);
  return (
    <Stack>
      <TextInput label={t('webCatalogKnowledge.col.productKind')} value={productKind} onChange={(e) => setProductKind(e.currentTarget.value)} required />
      <TextInput label={t('webCatalogKnowledge.col.use')} value={useCase} onChange={(e) => setUseCase(e.currentTarget.value)} required />
      <Select label={t('webCatalogKnowledge.col.verdict')} value={verdict} onChange={(v) => v && setVerdict(v)}
        data={VERDICTS.map((v) => ({ value: v, label: t(`webCatalogKnowledge.verdict.${v}`) }))} allowDeselect={false} />
      <TextInput label={t('webCatalogKnowledge.f.thickness')} value={thickness} onChange={(e) => setThickness(e.currentTarget.value)} />
      <Textarea label={t('webCatalogKnowledge.f.notes')} autosize minRows={2} value={notes} onChange={(e) => setNotes(e.currentTarget.value)} />
      {row?.status === 'approved' && <Text size="xs" c="dimmed">{t('webCatalogKnowledge.editApprovedNote')}</Text>}
      <Button loading={save.isPending} disabled={!productKind.trim() || !useCase.trim()} onClick={() => save.mutate(undefined as never)}>{t('webCatalogKnowledge.save')}</Button>
    </Stack>
  );
}

function TestPhrase() {
  const { t } = useT();
  const [phrase, setPhrase] = useState('');
  const [withDrafts, setWithDrafts] = useState(false);
  const test = useMutation({
    mutationFn: () => Ck.test(phrase, withDrafts),
    onError: (err) => notifications.show({ color: 'danger', message: readableApiErrorMessage(err) }),
  });
  const r: CkLookup | undefined = test.data;
  return (
    <Card withBorder radius="md" padding="md">
      <Stack>
        <Text size="sm" c="dimmed">{t('webCatalogKnowledge.test.help')}</Text>
        <Group align="flex-end">
          <TextInput style={{ flex: 1 }} label={t('webCatalogKnowledge.test.phrase')} placeholder={t('webCatalogKnowledge.test.placeholder')}
            value={phrase} onChange={(e) => setPhrase(e.currentTarget.value)} onKeyDown={(e) => e.key === 'Enter' && phrase.trim() && test.mutate()} />
          <Button loading={test.isPending} disabled={!phrase.trim()} onClick={() => test.mutate()}>{t('webCatalogKnowledge.test.run')}</Button>
        </Group>
        <Switch label={t('webCatalogKnowledge.test.withDrafts')} checked={withDrafts} onChange={(e) => setWithDrafts(e.currentTarget.checked)} />
        {r && (
          <Stack gap="xs">
            {r.includesDrafts && <Badge color="warning" variant="light">{t('webCatalogKnowledge.test.previewBadge')}</Badge>}
            {r.kind === 'none' && <Text size="sm">{t('webCatalogKnowledge.test.none')}</Text>}
            {r.preview && (
              <Alert color="info" title={t('webCatalogKnowledge.test.aiSays')}>
                <Text size="sm">{r.preview}</Text>
              </Alert>
            )}
            {r.notStocked.map((n) => (
              <Text key={n.entryId} size="sm">
                {t('webCatalogKnowledge.test.matchedNotStocked', { words: n.matchedText, name: n.name })}{' '}
                <Badge size="xs" variant="light" color="neutral">{t(`webCatalogKnowledge.level.${n.level}`)}</Badge>{' '}
                {n.standing !== 'approved' && <Badge size="xs" variant="light" color={STATUS_COLOR[n.standing]}>{t(`webCatalogKnowledge.status.${n.standing}`)}</Badge>}
              </Text>
            ))}
            {r.aliases.map((a) => (
              <Text key={a.aliasId} size="sm">
                {t('webCatalogKnowledge.test.matchedAlias', { words: a.matchedText, means: a.means.label })}{' '}
                <Badge size="xs" variant="light" color="neutral">{t(`webCatalogKnowledge.level.${a.level}`)}</Badge>{' '}
                {a.standing !== 'approved' && <Badge size="xs" variant="light" color={STATUS_COLOR[a.standing]}>{t(`webCatalogKnowledge.status.${a.standing}`)}</Badge>}
              </Text>
            ))}
          </Stack>
        )}
      </Stack>
    </Card>
  );
}
