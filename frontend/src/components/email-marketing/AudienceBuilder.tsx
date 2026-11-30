'use client';

import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Badge, Button, Card, Checkbox, FileButton, Group, Loader, Modal, SegmentedControl, Select, Stack, Text, TextInput, Textarea } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconSparkles, IconUpload, IconUsers } from '@tabler/icons-react';
import api from '@/utils/api';
import { useT } from '@/i18n/app';
import { errorMessage, skipReasonLabel, type Audience, type AudienceCount } from './types';

type Source = Audience['source'];
type FilterSpec = Audience['filterSpec'];

/** Live "who gets it" count for an audience spec (saved or not). */
export function AudienceCountCard({ spec, enabled = true }: { spec: Record<string, unknown> | null; enabled?: boolean }) {
  const { t } = useT();
  const [body, setBody] = useState(spec);
  useEffect(() => {
    const h = window.setTimeout(() => setBody(spec), 500);
    return () => window.clearTimeout(h);
  }, [spec]);
  const { data, isFetching, error } = useQuery<AudienceCount>({
    queryKey: ['email-audience-count', body],
    queryFn: () => api.post('/v1/email-marketing/audiences/count', body),
    enabled: enabled && !!body,
    placeholderData: (prev) => prev,
  });
  if (!enabled || !spec) return null;
  return (
    <Card withBorder radius="md" padding="sm">
      <Group justify="space-between" mb={4}>
        <Group gap="xs">
          <IconUsers size={16} />
          <Text fw={600} size="sm">{t('webEmailMarketing.audience.liveCount')}</Text>
        </Group>
        {isFetching && <Loader size="xs" />}
      </Group>
      {error ? (
        <Text size="sm" c="danger">{(error as Error).message}</Text>
      ) : data ? (
        <Stack gap={4}>
          <Text size="sm">{t('webEmailMarketing.audience.countLine', { sendable: data.sendable, matched: data.matched })}</Text>
          {Object.keys(data.skipReasons).length > 0 && (
            <Group gap={6}>
              {Object.entries(data.skipReasons).map(([reason, n]) => (
                <Badge key={reason} size="sm" variant="light" color="neutral">{`${skipReasonLabel(t, reason)}: ${n}`}</Badge>
              ))}
            </Group>
          )}
          {data.sample.length > 0 && (
            <Text size="xs" c="dimmed" lineClamp={2}>
              {t('webEmailMarketing.audience.sample', { names: data.sample.map((s) => s.name || s.email).join(', ') })}
            </Text>
          )}
        </Stack>
      ) : (
        <Loader size="xs" />
      )}
    </Card>
  );
}

/** Create or edit an audience: lead filters, a segment, a tag, or a CSV list; with consent mode and live count. */
export function AudienceBuilder({ opened, onClose, audience, onSaved }: { opened: boolean; onClose: () => void; audience?: Audience | null; onSaved?: (a: Audience) => void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [source, setSource] = useState<Source>('tag');
  const [tag, setTag] = useState<string | null>(null);
  const [segmentId, setSegmentId] = useState<string | null>(null);
  const [stageId, setStageId] = useState<string | null>(null);
  const [filterSpec, setFilterSpec] = useState<FilterSpec>(null);
  const [aiQuery, setAiQuery] = useState('');
  const [consentMode, setConsentMode] = useState<string>('org');
  const [csv, setCsv] = useState('');
  const [consentConfirmed, setConsentConfirmed] = useState(false);
  const [prospectListId, setProspectListId] = useState<string | null>(null);

  useEffect(() => {
    if (!opened) return;
    setName(audience?.name || '');
    setSource(audience?.source || 'tag');
    setTag(audience?.leadQuery?.tag || null);
    setSegmentId(audience?.leadQuery?.segmentId || null);
    setStageId(audience?.leadQuery?.stageId || null);
    setFilterSpec(audience?.filterSpec || null);
    setConsentMode(audience?.consentMode || 'org');
    setCsv('');
    setConsentConfirmed(false);
    setAiQuery('');
    setProspectListId(audience?.prospectListId || null);
  }, [opened, audience]);

  const { data: tagsData } = useQuery<{ tags: string[] }>({ queryKey: ['lead-tags'], queryFn: () => api.get('/leads/tags'), enabled: opened });
  const { data: segments = [] } = useQuery<Array<{ id: string; name: string }>>({ queryKey: ['vocabSegments'], queryFn: () => api.get('/v1/nurture/vocab/segments'), enabled: opened });
  const { data: prospectData } = useQuery<{ lists: Array<{ id: string; name: string; counts: Record<string, number> }> }>({
    queryKey: ['prospect-lists'],
    queryFn: () => api.get('/marketing/prospecting/lists'),
    enabled: opened && source === 'prospect_list',
  });
  const { data: stages = [] } = useQuery<Array<{ id: string; name: string }>>({ queryKey: ['leadStages'], queryFn: () => api.get('/lead-stages'), enabled: opened });

  const leadQuery = useMemo(() => {
    const q: Record<string, string> = {};
    if (source === 'tag' && tag) q.tag = tag;
    if (source === 'segment' && segmentId) q.segmentId = segmentId;
    if (source === 'filter' && stageId) q.stageId = stageId;
    return q;
  }, [source, tag, segmentId, stageId]);

  const spec = useMemo(() => {
    if (source === 'csv') return audience?.id && audience.source === 'csv' ? { audienceId: audience.id } : null;
    if (source === 'tag' && !tag) return null;
    if (source === 'segment' && !segmentId) return null;
    if (source === 'prospect_list') return prospectListId ? { source, prospectListId } : null;
    return { source, leadQuery, filterSpec: source === 'filter' ? filterSpec : null, consentMode: consentMode === 'org' ? null : consentMode };
  }, [source, leadQuery, filterSpec, consentMode, tag, segmentId, audience, prospectListId]);

  const ai = useMutation({
    mutationFn: (query: string) => api.post<{ filterSpec: NonNullable<FilterSpec>; valid: boolean; validationErrors?: string[] }>('/leads/ai-filter', { query, execute: false }),
    onSuccess: (res) => {
      if (!res.valid || !res.filterSpec?.filters?.length) {
        notifications.show({ color: 'warning', message: res.filterSpec?.explanation || res.validationErrors?.join(', ') || t('webEmailMarketing.audience.aiNotUnderstood') });
        return;
      }
      setFilterSpec(res.filterSpec);
    },
    onError: (err) => notifications.show({ color: 'danger', message: errorMessage(err, t('app.failed')) }),
  });

  const save = useMutation({
    mutationFn: async () => {
      const body: Record<string, unknown> = {
        name,
        source,
        leadQuery,
        filterSpec: source === 'filter' ? filterSpec : null,
        consentMode: consentMode === 'org' ? null : consentMode,
        ...(source === 'prospect_list' ? { prospectListId } : {}),
      };
      if (audience?.id) {
        const saved = await api.patch<Audience>(`/v1/email-marketing/audiences/${audience.id}`, body);
        if (source === 'csv' && csv.trim()) await api.post(`/v1/email-marketing/audiences/${audience.id}/import`, { csv, consentConfirmed });
        return saved;
      }
      return api.post<Audience & { imported?: { added: number; invalid: number } }>('/v1/email-marketing/audiences', { ...body, csv: source === 'csv' ? csv : undefined, consentConfirmed });
    },
    onSuccess: (saved: any) => {
      qc.invalidateQueries({ queryKey: ['email-audiences'] });
      qc.invalidateQueries({ queryKey: ['email-audience-count'] });
      if (saved?.imported) notifications.show({ color: 'success', message: t('webEmailMarketing.audience.imported', { added: saved.imported.added, invalid: saved.imported.invalid }) });
      else notifications.show({ color: 'success', message: t('app.saved') });
      onSaved?.(saved);
      onClose();
    },
    onError: (err) => notifications.show({ color: 'danger', message: errorMessage(err, t('app.failed')) }),
  });

  const canSave =
    name.trim() && (source !== 'tag' || tag) && (source !== 'segment' || segmentId) && (source !== 'csv' || audience?.id || csv.trim()) && (source !== 'prospect_list' || prospectListId);

  return (
    <Modal opened={opened} onClose={onClose} size="lg" title={audience?.id ? t('webEmailMarketing.audience.editTitle') : t('webEmailMarketing.audience.newTitle')}>
      <Stack gap="sm">
        <TextInput label={t('webEmailMarketing.audience.name')} placeholder={t('webEmailMarketing.audience.namePlaceholder')} value={name} onChange={(e) => setName(e.currentTarget.value)} required />
        <div>
          <Text size="sm" fw={500} mb={4}>{t('webEmailMarketing.audience.source')}</Text>
          <SegmentedControl
            fullWidth
            disabled={!!audience?.id}
            value={source}
            onChange={(v) => setSource(v as Source)}
            data={[
              { value: 'tag', label: t('webEmailMarketing.audience.sourceTag') },
              { value: 'segment', label: t('webEmailMarketing.audience.sourceSegment') },
              { value: 'filter', label: t('webEmailMarketing.audience.sourceFilter') },
              { value: 'csv', label: t('webEmailMarketing.audience.sourceCsv') },
              { value: 'prospect_list', label: t('webColdEmail.audience.source') },
            ]}
          />
        </div>

        {source === 'tag' && (
          <Select searchable label={t('webEmailMarketing.audience.tag')} data={tagsData?.tags || []} value={tag} onChange={setTag} nothingFoundMessage={t('app.noResults')} />
        )}
        {source === 'segment' && (
          <Select searchable label={t('webEmailMarketing.audience.segment')} data={segments.map((s) => ({ value: s.id, label: s.name }))} value={segmentId} onChange={setSegmentId} nothingFoundMessage={t('app.noResults')} />
        )}
        {source === 'filter' && (
          <Stack gap="xs">
            <Select clearable label={t('webEmailMarketing.audience.stage')} data={(Array.isArray(stages) ? stages : []).map((s) => ({ value: s.id, label: s.name }))} value={stageId} onChange={setStageId} />
            <Group align="flex-end" wrap="nowrap">
              <TextInput style={{ flex: 1 }} label={t('webEmailMarketing.audience.aiFilter')} placeholder={t('webEmailMarketing.audience.aiFilterPlaceholder')} value={aiQuery} onChange={(e) => setAiQuery(e.currentTarget.value)} />
              <Button variant="light" leftSection={<IconSparkles size={14} />} loading={ai.isPending} disabled={aiQuery.trim().length < 3} onClick={() => ai.mutate(aiQuery.trim())}>
                {t('webEmailMarketing.audience.aiApply')}
              </Button>
            </Group>
            {filterSpec?.filters?.length ? (
              <Alert color="info" withCloseButton onClose={() => setFilterSpec(null)} title={t('webEmailMarketing.audience.aiFilterOn')}>
                {filterSpec.explanation || t('webEmailMarketing.audience.filtersCount', { n: filterSpec.filters.length })}
              </Alert>
            ) : null}
          </Stack>
        )}
        {source === 'csv' && (
          <Stack gap="xs">
            <Text size="sm" c="dimmed">{t('webEmailMarketing.audience.csvHelp')}</Text>
            <Group>
              <FileButton accept=".csv,text/csv" onChange={(file) => file && file.text().then(setCsv)}>
                {(props) => <Button {...props} variant="light" leftSection={<IconUpload size={14} />}>{t('webEmailMarketing.audience.csvChoose')}</Button>}
              </FileButton>
              {csv && <Text size="xs" c="dimmed">{t('webEmailMarketing.audience.csvRows', { n: Math.max(0, csv.trim().split(/\r?\n/).length - 1) })}</Text>}
            </Group>
            <Textarea autosize minRows={3} maxRows={8} placeholder={'email,name,city\nasha@example.com,Asha,Jaipur'} value={csv} onChange={(e) => setCsv(e.currentTarget.value)} />
            <Checkbox checked={consentConfirmed} onChange={(e) => setConsentConfirmed(e.currentTarget.checked)} label={t('webEmailMarketing.audience.consentConfirm')} />
          </Stack>
        )}

        {source === 'prospect_list' && (
          <Stack gap="xs">
            <Select
              searchable
              label={t('webColdEmail.audience.list')}
              data={(prospectData?.lists || []).map((l) => ({ value: l.id, label: `${l.name} (${l.counts?.verified ?? 0})` }))}
              value={prospectListId}
              onChange={setProspectListId}
              nothingFoundMessage={t('app.noResults')}
            />
            <Text size="sm" c="dimmed">{t('webColdEmail.audience.help')}</Text>
          </Stack>
        )}

        {source !== 'prospect_list' && <Select
          label={t('webEmailMarketing.audience.consentMode')}
          value={consentMode}
          onChange={(v) => setConsentMode(v || 'org')}
          data={[
            { value: 'org', label: t('webEmailMarketing.audience.consentOrg') },
            { value: 'opt_out', label: t('webEmailMarketing.consent.optOut') },
            { value: 'opt_in_only', label: t('webEmailMarketing.consent.optInOnly') },
          ]}
        />}

        <AudienceCountCard spec={spec} />

        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>{t('app.cancel')}</Button>
          <Button loading={save.isPending} disabled={!canSave} onClick={() => save.mutate()}>{t('app.save')}</Button>
        </Group>
      </Stack>
    </Modal>
  );
}
