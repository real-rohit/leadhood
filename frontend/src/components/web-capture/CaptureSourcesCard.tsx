'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Badge,
  Button,
  Card,
  Code,
  Group,
  Modal,
  ScrollArea,
  SegmentedControl,
  Select,
  Stack,
  Switch,
  Table,
  TagsInput,
  Text,
  TextInput,
  Textarea,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import api from '@/utils/api';
import { useT } from '@/i18n/app';

interface Source {
  key: string;
  label: string;
  status: 'active' | 'off';
  version: number;
  recipe: Record<string, unknown>;
  health: { status: 'green' | 'red' | 'unknown'; lastError: string | null; brokenUrl: string | null } | null;
}

interface DetailRead {
  url: string;
  values: Record<string, string>;
  emptyColumns: string[];
  challenge?: boolean;
}

interface Read {
  isProductPage?: boolean;
  vendor?: Record<string, string> | null;
  offering?: Record<string, string> | null;
  missing?: string[];
  challenge?: boolean;
  listLinks?: number;
  /** A recipe with a list block: what it reads on a list page. */
  list?: { rowsFound: number; sample: Array<Record<string, string>>; emptyColumns: string[]; hasNext: boolean };
  /** A recipe with a detail block: what it reads on up to 2 detail pages. */
  detail?: DetailRead[];
}

type Want = 'product' | 'list' | 'detail';

interface Proposal {
  recipe: Record<string, unknown>;
  errors: string[];
  test: Read | null;
  outlineChars?: number;
}

interface DetailBlock {
  linkColumn?: string;
  link?: { selector?: string; attr?: string };
  columns?: Array<{ name: string }>;
  maxPerRun?: number;
}

interface Repair {
  fixed: string[];
  stillMissing: string[];
  message: string;
  proposedRecipe: Record<string, unknown>;
  extracted: Read;
}

const EXAMPLE = {
  key: 'example-directory',
  label: 'Example directory',
  hosts: ['www.example.com'],
  productDetect: '.supplier-card',
  listLinks: 'a.product-link',
  vendor: {
    company: { selector: '.supplier-card .name' },
    phone: { selector: '.supplier-card .tel', strip: 'Tel:' },
    country: { selector: '.supplier-card .country' },
    profileUrl: { selector: '.supplier-card a', attr: 'href' },
  },
  offering: { name: { selector: 'h1' }, price: { selector: '.price' } },
};

/** Rows as a small table: one column per field, links shortened. */
function RowsTable({ rows, first }: { rows: Array<Record<string, string>>; first?: string }) {
  const { t } = useT();
  const cols = Array.from(new Set([...(first ? [first] : []), ...rows.flatMap((r) => Object.keys(r))]));
  if (rows.length === 0 || cols.length === 0) return null;
  return (
    <ScrollArea type="auto">
      <Table striped withTableBorder fz="xs" miw={Math.max(400, cols.length * 130)}>
        <Table.Thead>
          <Table.Tr>
            {cols.map((c) => (
              <Table.Th key={c}>{c}</Table.Th>
            ))}
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {rows.map((r, i) => (
            <Table.Tr key={i}>
              {cols.map((c) => (
                <Table.Td key={c} miw={100} maw={260} style={{ overflowWrap: 'break-word' }}>
                  {/^https?:\/\//.test(r[c] ?? '') ? (
                    <a href={r[c]} target="_blank" rel="noreferrer">
                      {t('webCaptureSources.link')}
                    </a>
                  ) : (
                    r[c] ?? ''
                  )}
                </Table.Td>
              ))}
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </ScrollArea>
  );
}

function ReadView({ r }: { r: Read }) {
  const { t } = useT();
  const missing = r.missing ?? [];
  const head = [
    typeof r.isProductPage === 'boolean' ? (r.isProductPage ? t('webCaptureSources.isProduct') : t('webCaptureSources.notProduct')) : null,
    r.challenge ? t('webCaptureSources.challenge') : null,
    typeof r.listLinks === 'number' ? t('webCaptureSources.links', { n: r.listLinks }) : null,
  ].filter(Boolean);
  return (
    <Stack gap={4} mt="xs">
      {head.length > 0 && (
        <Text size="xs" c="dimmed">
          {head.join(' · ')}
        </Text>
      )}
      {r.vendor && <Code block>{JSON.stringify({ vendor: r.vendor, offering: r.offering }, null, 2)}</Code>}
      {r.list && (
        <>
          <Text size="xs">
            {t('webCaptureSources.listRows', { n: r.list.rowsFound })} · {r.list.hasNext ? t('webCaptureSources.listNext') : t('webCaptureSources.listNoNext')}
          </Text>
          <RowsTable rows={r.list.sample} />
          {r.list.emptyColumns.length > 0 && (
            <Text size="xs" c="danger">
              {t('webCaptureSources.listEmpty')}: {r.list.emptyColumns.join(', ')}
            </Text>
          )}
        </>
      )}
      {r.detail && (
        <>
          <Text size="xs" fw={600}>
            {t('webCaptureSources.detailRead', { n: r.detail.length })}
          </Text>
          {r.detail.length === 0 ? (
            <Text size="xs" c="dimmed">
              {t('webCaptureSources.detailNoLinks')}
            </Text>
          ) : (
            <>
              <RowsTable rows={r.detail.map((d) => ({ url: d.url, ...d.values }))} first="url" />
              {r.detail.map((d) =>
                d.challenge || d.emptyColumns.length > 0 ? (
                  <Text key={d.url} size="xs" c="danger" style={{ overflowWrap: 'anywhere' }}>
                    {d.url}: {d.challenge ? t('webCaptureSources.challenge') : `${t('webCaptureSources.listEmpty')}: ${d.emptyColumns.join(', ')}`}
                  </Text>
                ) : null,
              )}
            </>
          )}
        </>
      )}
      {missing.length > 0 && (
        <Text size="xs" c="danger">
          {t('webCaptureSources.missing')}: {missing.join(', ')}
        </Text>
      )}
    </Stack>
  );
}

/** One line on what a recipe's detail block reads: where the link comes from and which fields. */
function DetailSummary({ detail }: { detail: DetailBlock }) {
  const { t } = useT();
  const from = detail.linkColumn
    ? t('webCaptureSources.detailFromColumn', { name: detail.linkColumn })
    : detail.link?.selector
      ? t('webCaptureSources.detailFromLink', { selector: detail.link.selector })
      : t('webCaptureSources.detailFromProducts');
  const cols = (detail.columns ?? []).map((c) => c.name).filter(Boolean);
  return (
    <Text size="xs" c="dimmed" mt={4}>
      {t('webCaptureSources.detailBlock')}: {from} · {t('webCaptureSources.detailColumns')}: {cols.length ? cols.join(', ') : '-'} ·{' '}
      {t('webCaptureSources.detailMax', { n: detail.maxPerRun ?? 100 })}
    </Text>
  );
}

/** "Write recipe with AI": sample pages in, a tested recipe out; nothing is saved until Save. */
function ProposeModal({ opened, onClose, sources, onEdit }: { opened: boolean; onClose: () => void; sources: Source[]; onEdit: (recipe: unknown) => void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [want, setWant] = useState<Want>('product');
  const [url1, setUrl1] = useState('');
  const [url2, setUrl2] = useState('');
  const [fields, setFields] = useState<string[]>([]);
  const [listKey, setListKey] = useState<string | null>(null);
  const [proposal, setProposal] = useState<Proposal | null>(null);

  const fail = (e: Error) => notifications.show({ color: 'danger', message: e.message });
  const reset = () => {
    setProposal(null);
    onClose();
  };

  const run = useMutation({
    mutationFn: () =>
      api.post<Proposal>('/capture/sources/propose', {
        want,
        sampleUrls: [url1.trim(), url2.trim()].filter(Boolean),
        ...(fields.length ? { fields } : {}),
        ...(want === 'detail' && listKey ? { listRecipeKey: listKey } : {}),
      }),
    onSuccess: setProposal,
    onError: fail,
  });
  const save = useMutation({
    mutationFn: (recipe: unknown) => api.post('/capture/sources', { recipe }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['capture-sources'] });
      notifications.show({ color: 'primary', message: t('webCaptureSources.saved') });
      reset();
    },
    onError: fail,
  });

  // Detail pages belong to a list recipe (rows) or a links-only recipe (each product link is a row).
  const listSources = sources.filter((s) => !!s.recipe.list || !!s.recipe.listLinks).map((s) => ({ value: s.key, label: s.label }));
  const needsList = want === 'detail' && !listKey;
  const errors = proposal?.errors ?? [];

  return (
    <Modal opened={opened} onClose={reset} title={t('webCaptureSources.aiTitle')} size="xl">
      <Stack gap="sm">
        <Text size="xs" c="dimmed">
          {t('webCaptureSources.aiHelp')}
        </Text>
        <SegmentedControl
          value={want}
          onChange={(v) => {
            setWant(v as Want);
            setProposal(null);
          }}
          data={[
            { value: 'product', label: t('webCaptureSources.wantProduct') },
            { value: 'list', label: t('webCaptureSources.wantList') },
            { value: 'detail', label: t('webCaptureSources.wantDetail') },
          ]}
        />
        <TextInput
          label={t('webCaptureSources.aiUrl1')}
          value={url1}
          onChange={(e) => setUrl1(e.currentTarget.value)}
          placeholder="https://www.example.com/..."
        />
        <TextInput
          label={t('webCaptureSources.aiUrl2')}
          value={url2}
          onChange={(e) => setUrl2(e.currentTarget.value)}
          placeholder="https://www.example.com/..."
        />
        <TagsInput
          label={t('webCaptureSources.aiFields')}
          description={t('webCaptureSources.aiFieldsHelp')}
          value={fields}
          onChange={setFields}
          placeholder="company, phone, city"
        />
        {want === 'detail' && (
          <Select
            label={t('webCaptureSources.aiListRecipe')}
            description={t('webCaptureSources.aiListRecipeHelp')}
            data={listSources}
            value={listKey}
            onChange={setListKey}
            required
            withAsterisk
            error={needsList && url1.trim() ? t('webCaptureSources.aiListRecipeNeeded') : undefined}
          />
        )}
        <Group>
          <Button size="xs" loading={run.isPending} disabled={!url1.trim() || needsList} onClick={() => run.mutate()}>
            {proposal ? t('webCaptureSources.aiAgain') : t('webCaptureSources.aiWrite')}
          </Button>
        </Group>

        {proposal && (
          <Stack gap="xs">
            {errors.length > 0 && (
              <Stack gap={2}>
                <Text size="xs" fw={600} c="danger">
                  {t('webCaptureSources.aiErrors')}
                </Text>
                {errors.map((e) => (
                  <Text key={e} size="xs" c="danger">
                    {e}
                  </Text>
                ))}
              </Stack>
            )}
            {proposal.test ? (
              <ReadView r={proposal.test} />
            ) : (
              <Text size="xs" c="dimmed">
                {t('webCaptureSources.aiNoTest')}
              </Text>
            )}
            <Text size="xs" fw={600}>
              {t('webCaptureSources.aiRecipe')}
            </Text>
            <Code block>{JSON.stringify(proposal.recipe, null, 2)}</Code>
            <Group>
              <Button size="xs" loading={save.isPending} onClick={() => save.mutate(proposal.recipe)}>
                {t('webCaptureSources.save')}
              </Button>
              <Button
                size="xs"
                variant="light"
                onClick={() => {
                  onEdit(proposal.recipe);
                  reset();
                }}
              >
                {t('webCaptureSources.aiEdit')}
              </Button>
              <Button size="xs" variant="subtle" color="danger" onClick={reset}>
                {t('webCaptureSources.discard')}
              </Button>
            </Group>
          </Stack>
        )}
      </Stack>
    </Modal>
  );
}

/** Other directory sites the extension reads by recipe: list, test, repair, and the AI reader note. */
export function CaptureSourcesCard() {
  const { t } = useT();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['capture-sources'], queryFn: () => api.get<{ items: Source[] }>('/capture/sources') });
  const [json, setJson] = useState('');
  const [testUrl, setTestUrl] = useState('');
  const [result, setResult] = useState<Read | null>(null);
  const [repairKey, setRepairKey] = useState<string | null>(null);
  const [repairUrl, setRepairUrl] = useState('');
  const [repair, setRepair] = useState<Repair | null>(null);
  const [aiOpen, setAiOpen] = useState(false);

  const fail = (e: Error) => notifications.show({ color: 'danger', message: e.message });
  const refresh = () => qc.invalidateQueries({ queryKey: ['capture-sources'] });

  const save = useMutation({
    mutationFn: (body: { recipe: unknown; status?: string }) => api.post('/capture/sources', body),
    onSuccess: () => {
      refresh();
      notifications.show({ color: 'primary', message: t('webCaptureSources.saved') });
    },
    onError: fail,
  });
  const remove = useMutation({
    mutationFn: (key: string) => api.delete(`/capture/sources/${encodeURIComponent(key)}`),
    onSuccess: refresh,
    onError: fail,
  });
  const test = useMutation({
    mutationFn: (body: { key?: string; recipe?: unknown; url: string }) => api.post<Read>('/capture/sources/test', body),
    onSuccess: setResult,
    onError: fail,
  });
  const propose = useMutation({
    mutationFn: (body: { key: string; url: string }) => api.post<Repair>('/capture/sources/repair', body),
    onSuccess: setRepair,
    onError: fail,
  });

  const parse = (): unknown | null => {
    try {
      return JSON.parse(json);
    } catch {
      notifications.show({ color: 'danger', message: t('webCaptureSources.badJson') });
      return null;
    }
  };

  const items = q.data?.items ?? [];
  return (
    <Card withBorder radius="md" p="lg">
      <Group justify="space-between" wrap="nowrap" align="flex-start">
        <Title order={4}>{t('webCaptureSources.title')}</Title>
        <Button size="xs" variant="light" onClick={() => setAiOpen(true)}>
          {t('webCaptureSources.aiButton')}
        </Button>
      </Group>
      <Text size="sm" c="dimmed" mb="sm">
        {t('webCaptureSources.intro')}
      </Text>
      <ProposeModal opened={aiOpen} onClose={() => setAiOpen(false)} sources={items} onEdit={(r) => setJson(JSON.stringify(r, null, 2))} />

      {items.length === 0 ? (
        <Text size="sm" c="dimmed">
          {t('webCaptureSources.none')}
        </Text>
      ) : (
        <Stack gap="sm">
          {items.map((s) => (
            <Card key={s.key} withBorder radius="md" p="sm">
              <Group justify="space-between" wrap="nowrap">
                <Group gap="xs">
                  <Badge color={s.health?.status === 'red' ? 'danger' : s.health?.status === 'green' ? 'success' : 'gray'}>
                    {s.health?.status === 'red'
                      ? t('webCaptureHealth.broken')
                      : s.health?.status === 'green'
                        ? t('webCaptureHealth.ok')
                        : t('webCaptureHealth.unknown')}
                  </Badge>
                  <Text fw={600} size="sm">
                    {s.label}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {((s.recipe.hosts as string[]) ?? []).join(', ')} · v{s.version}
                  </Text>
                </Group>
                <Group gap="xs" wrap="nowrap">
                  <Switch
                    checked={s.status === 'active'}
                    onChange={(e) => save.mutate({ recipe: s.recipe, status: e.currentTarget.checked ? 'active' : 'off' })}
                    label={t('webCaptureSources.active')}
                  />
                  <Button size="compact-xs" variant="light" onClick={() => setJson(JSON.stringify(s.recipe, null, 2))}>
                    {t('webCaptureSources.edit')}
                  </Button>
                  <Button
                    size="compact-xs"
                    variant="light"
                    color={s.health?.status === 'red' ? 'danger' : 'primary'}
                    onClick={() => {
                      setRepairKey(s.key);
                      setRepair(null);
                      setRepairUrl(s.health?.brokenUrl ?? '');
                    }}
                  >
                    {t('webCaptureSources.repair')}
                  </Button>
                  <Button size="compact-xs" variant="subtle" color="danger" loading={remove.isPending} onClick={() => remove.mutate(s.key)}>
                    {t('webCaptureSources.delete')}
                  </Button>
                </Group>
              </Group>
              {!!s.recipe.detail && <DetailSummary detail={s.recipe.detail as DetailBlock} />}
              {s.health?.status === 'red' && s.health.lastError && (
                <Text size="xs" c="danger" mt={4}>
                  {s.health.lastError}
                </Text>
              )}
              {repairKey === s.key && (
                <Stack gap="xs" mt="sm">
                  <Text size="xs" c="dimmed">
                    {t('webCaptureSources.repairHelp')}
                  </Text>
                  <Group align="flex-end">
                    <TextInput
                      style={{ flex: 1 }}
                      value={repairUrl}
                      onChange={(e) => setRepairUrl(e.currentTarget.value)}
                      placeholder="https://www.example.com/product/123"
                    />
                    <Button size="xs" loading={propose.isPending} disabled={!repairUrl.trim()} onClick={() => propose.mutate({ key: s.key, url: repairUrl.trim() })}>
                      {t('webCaptureSources.propose')}
                    </Button>
                  </Group>
                  {repair && (
                    <>
                      <Text size="sm">{repair.message}</Text>
                      {repair.fixed.length > 0 && (
                        <Text size="xs">
                          {t('webCaptureSources.fixed')}: {repair.fixed.join(', ')}
                        </Text>
                      )}
                      <ReadView r={repair.extracted} />
                      {repair.fixed.length > 0 && (
                        <Group>
                          <Button size="xs" loading={save.isPending} onClick={() => save.mutate({ recipe: repair.proposedRecipe }, { onSuccess: () => setRepair(null) })}>
                            {t('webCaptureSources.saveRepair')}
                          </Button>
                        </Group>
                      )}
                    </>
                  )}
                </Stack>
              )}
            </Card>
          ))}
        </Stack>
      )}

      <Text fw={600} mt="lg" mb={4}>
        {t('webCaptureSources.editorTitle')}
      </Text>
      <Text size="xs" c="dimmed" mb="xs">
        {t('webCaptureSources.editorHelp')}
      </Text>
      <Textarea
        autosize
        minRows={6}
        maxRows={18}
        styles={{ input: { fontFamily: 'monospace', fontSize: 12 } }}
        value={json}
        onChange={(e) => setJson(e.currentTarget.value)}
        placeholder={JSON.stringify(EXAMPLE, null, 2)}
      />
      <Group mt="xs" align="flex-end">
        <TextInput
          style={{ flex: 1 }}
          label={t('webCaptureSources.testUrl')}
          value={testUrl}
          onChange={(e) => setTestUrl(e.currentTarget.value)}
          placeholder="https://www.example.com/product/123"
        />
        <Button
          size="xs"
          variant="light"
          loading={test.isPending}
          disabled={!json.trim() || !testUrl.trim()}
          onClick={() => {
            const recipe = parse();
            if (recipe) test.mutate({ recipe, url: testUrl.trim() });
          }}
        >
          {t('webCaptureSources.test')}
        </Button>
        <Button
          size="xs"
          loading={save.isPending}
          disabled={!json.trim()}
          onClick={() => {
            const recipe = parse();
            if (recipe) save.mutate({ recipe });
          }}
        >
          {t('webCaptureSources.save')}
        </Button>
      </Group>
      {result && <ReadView r={result} />}
      <Text size="xs" c="dimmed" mt="md">
        {t('webCaptureSources.aiNote')}
      </Text>
    </Card>
  );
}
