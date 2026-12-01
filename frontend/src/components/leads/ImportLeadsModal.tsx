'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Modal,
  Stack,
  Group,
  Text,
  Button,
  Select,
  MultiSelect,
  Textarea,
  Table,
  Badge,
  Alert,
  SegmentedControl,
  FileButton,
  ScrollArea,
  Divider,
  Loader,
  Checkbox,
  Code,
  Anchor,
  Progress,
} from '@mantine/core';
import {
  IconUpload,
  IconDownload,
  IconList,
  IconFileSpreadsheet,
  IconCheck,
  IconAlertTriangle,
} from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import Link from 'next/link';
import api, { isAbortError } from '@/utils/api';
import { useAuthStore } from '@/store/auth.store';
import {
  applyColumnMapping,
  ColumnMapping,
  downloadSampleCsv,
  EMPTY_COLUMN_MAPPING,
  MappedLeadRow,
  parseCsv,
  parsePasteList,
  suggestColumnMapping,
  unmappedCsvHeaders,
} from '@/utils/lead-import';
import { useT, type AppKey } from '@/i18n/app';

type ImportMode = 'paste' | 'csv';
type Step = 'input' | 'preview' | 'job' | 'done';

interface SegmentOption {
  id: string;
  label: string;
  slug?: string;
  isActive?: boolean;
}

interface StageOption {
  value: string;
  label: string;
}

interface ImportPreviewRow {
  index: number;
  name: string;
  phone: string;
  email: string | null;
  company: string | null;
  city?: string | null;
  state?: string | null;
  product?: string | null;
  leadType?: string | null;
  businessType?: string | null;
  segmentLabel?: string | null;
  segmentIsNew?: boolean;
  extractedData?: Record<string, unknown> | null;
  status: 'ready' | 'invalid' | 'duplicate' | 'duplicate_in_file' | 'will_mark_customer';
  reason?: string;
  willStayUnassigned?: boolean;
  willAssignTo?: { id: string; name: string };
}

interface ImportResult {
  dryRun: boolean;
  summary: {
    total: number;
    ready: number;
    invalid: number;
    duplicate: number;
    duplicateInFile: number;
    willCreate: number;
    created: number;
    unassigned?: number;
    assigned?: number;
    assignmentMode?: string;
    autoAssignedByAgent?: { agentId: string; name: string; count: number }[];
    segmentLabel: string;
    segmentsCreated?: number;
  };
  preview: ImportPreviewRow[];
  previewTruncated?: boolean;
}

interface ImportJobStatus {
  id: string;
  dryRun: boolean;
  state: string;
  uploaded: number;
  total: number;
  progress?: { phase: string; total: number; processed: number; created: number };
  result?: ImportResult;
  error?: string;
}

interface ImportLeadsModalProps {
  opened: boolean;
  onClose: () => void;
  segments: SegmentOption[];
  stages: StageOption[];
  onSuccess: () => void;
}

const COUNTRY_CODES = [
  { value: '91', label: '🇮🇳 +91 India' },
  { value: '1', label: '🇺🇸 +1 US/CA' },
  { value: '44', label: '🇬🇧 +44 UK' },
  { value: '971', label: '🇦🇪 +971 UAE' },
  { value: '966', label: '🇸🇦 +966 KSA' },
];

const SELECT_COMBO = { clickOutsideEvents: ['mouseup', 'touchend'] } as any;

function extractedJsonPreview(
  data: Record<string, unknown> | null | undefined,
): string {
  if (!data) return '';
  const { human_confirmed_facts: _ignored, ...rest } = data;
  if (Object.keys(rest).length === 0) return '';
  return JSON.stringify(rest, null, 2);
}

function dash(value: string | null | undefined): string {
  return value?.trim() ? value : '—';
}

function toImportPayload(row: MappedLeadRow) {
  return {
    name: row.name || undefined,
    phone: row.phone,
    email: row.email || undefined,
    company: row.company || undefined,
    city: row.city || undefined,
    state: row.state || undefined,
    product: row.product || undefined,
    businessType: row.businessType || undefined,
    segment: row.segment || undefined,
    ...(row.extraFields ? { extraFields: row.extraFields } : {}),
  };
}

export function ImportLeadsModal({
  opened,
  onClose,
  segments,
  stages,
  onSuccess,
}: ImportLeadsModalProps) {
  const { t } = useT();
  const [mode, setMode] = useState<ImportMode>('paste');
  const [step, setStep] = useState<Step>('input');
  const [segmentId, setSegmentId] = useState<string | null>(null);
  const [stageId, setStageId] = useState<string | null>(null);
  const [assignmentMode, setAssignmentMode] = useState<
    'unassigned' | 'single' | 'auto'
  >('unassigned');
  const [assignedUserId, setAssignedUserId] = useState<string | null>(null);
  const [assigneeUserIds, setAssigneeUserIds] = useState<string[]>([]);
  const [assignStrategy, setAssignStrategy] = useState<
    'round_robin' | 'least_open'
  >('round_robin');
  const [reassignDuplicates, setReassignDuplicates] = useState(false);
  const [asCustomer, setAsCustomer] = useState(false);
  const { userProfile } = useAuthStore();
  const requestAbortRef = useRef<AbortController | null>(null);

  const abortInFlight = useCallback(() => {
    requestAbortRef.current?.abort();
    requestAbortRef.current = null;
  }, []);
  const isAgent = userProfile?.role === 'agent';
  const { data: usersList = [] } = useQuery<
    { id: string; name: string; role?: string }[]
  >({
    queryKey: ['usersList'],
    queryFn: () => api.get('/auth/users'),
    enabled: opened && !isAgent,
  });
  const salesUsers = useMemo(() => {
    const sales = usersList.filter(
      (u) => !u.role || u.role === 'agent' || u.role === 'manager',
    );
    return (sales.length > 0 ? sales : usersList).map((u) => ({
      value: u.id,
      label: u.role ? `${u.name} (${u.role})` : u.name,
    }));
  }, [usersList]);
  const [includeUnmapped, setIncludeUnmapped] = useState(false);
  const [countryCode, setCountryCode] = useState('91');
  const [pasteText, setPasteText] = useState('');
  const [csvHeaders, setCsvHeaders] = useState<string[]>([]);
  const [csvRows, setCsvRows] = useState<string[][]>([]);
  const [csvFileName, setCsvFileName] = useState<string | null>(null);
  const [mapping, setMapping] = useState<ColumnMapping>(EMPTY_COLUMN_MAPPING);
  const [job, setJob] = useState<{ id: string; phase: 'verify' | 'import' } | null>(null);
  const [uploadProgress, setUploadProgress] = useState<{ uploaded: number; total: number } | null>(null);
  const storageKey = `lead-import:${userProfile?.organizationId}:${userProfile?.id}`;
  const { data: jobStatus, error: jobStatusError } = useQuery<ImportJobStatus>({
    queryKey: ['lead-import-job', storageKey, job?.id, job?.phase],
    queryFn: () => api.get(`/leads/import-jobs/${job!.id}?phase=${job!.phase}`),
    enabled: opened && !!job && step === 'job',
    refetchInterval: (query) => ['completed', 'failed'].includes(query.state.data?.state ?? '') ? false : 2000,
    retry: 3,
  });
  const [result, setResult] = useState<ImportResult | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [importing, setImporting] = useState(false);

  const segmentOptions = useMemo(
    () =>
      segments
        .filter((s) => s.isActive !== false)
        .map((s) => ({ value: s.id, label: s.label })),
    [segments],
  );

  const headerOptions = useMemo(
    () => csvHeaders.map((h) => ({ value: h, label: h })),
    [csvHeaders],
  );

  const leftoverHeaders = useMemo(
    () => unmappedCsvHeaders(csvHeaders, mapping),
    [csvHeaders, mapping],
  );

  const reset = useCallback(() => {
    setMode('paste');
    setStep('input');
    setSegmentId(null);
    setStageId(null);
    setAssignmentMode('unassigned');
    setAssignedUserId(null);
    setAssigneeUserIds([]);
    setAssignStrategy('round_robin');
    setReassignDuplicates(false);
    setAsCustomer(false);
    setIncludeUnmapped(false);
    setCountryCode('91');
    setPasteText('');
    setCsvHeaders([]);
    setCsvRows([]);
    setCsvFileName(null);
    setMapping(EMPTY_COLUMN_MAPPING);
    setJob(null);
    setUploadProgress(null);
    setResult(null);
    setVerifying(false);
    setImporting(false);
  }, []);

  useEffect(() => {
    if (!opened) {
      abortInFlight();
      reset();
    }
  }, [opened, reset, abortInFlight]);

  useEffect(() => {
    if (!opened || !userProfile?.id) return;
    const saved = localStorage.getItem(storageKey);
    if (!saved) return;
    try {
      const active = JSON.parse(saved) as { id: string; phase: 'verify' | 'import'; asCustomer: boolean; includeUnmapped: boolean };
      if (!active.id || !['verify', 'import'].includes(active.phase)) return;
      setJob({ id: active.id, phase: active.phase });
      setAsCustomer(active.asCustomer);
      setIncludeUnmapped(active.includeUnmapped);
      setStep('job');
    } catch { localStorage.removeItem(storageKey); }
  }, [opened, storageKey, userProfile?.id]);

  useEffect(() => {
    if (!opened || step !== 'job' || jobStatus?.state !== 'completed' || !jobStatus.result) return;
    setResult(jobStatus.result);
    setVerifying(false);
    setImporting(false);
    setStep(jobStatus.dryRun ? 'preview' : 'done');
    if (!jobStatus.dryRun) {
      localStorage.removeItem(storageKey);
      notifications.show({ title: t('webSales.leadImport.importComplete'), message: asCustomer ? t('webSales.leadImport.createdNCustomers', { n: jobStatus.result.summary.created.toLocaleString('en-IN') }) : t('webSales.leadImport.createdNLeads', { n: jobStatus.result.summary.created.toLocaleString('en-IN') }), color: 'success' });
      onSuccess();
    }
  }, [opened, step, jobStatus, storageKey, asCustomer, onSuccess, t]);

  const rememberJob = (id: string, phase: 'verify' | 'import') => {
    localStorage.setItem(storageKey, JSON.stringify({ id, phase, asCustomer, includeUnmapped }));
    setJob({ id, phase });
  };

  const handleCsvFile = async (file: File | null) => {
    if (!file) return;
    const text = await file.text();
    const parsed = parseCsv(text);
    if (!parsed.headers.length) {
      notifications.show({
        title: t('webSales.leadImport.emptyCsv'),
        message: t('webSales.leadImport.noHeaders'),
        color: 'danger',
      });
      return;
    }
    const suggested = suggestColumnMapping(parsed.headers);
    setCsvFileName(file.name);
    setCsvHeaders(parsed.headers);
    setCsvRows(parsed.rows);
    setMapping(suggested);
  };

  const localMappedPreview = useMemo(() => {
    if (mode === 'paste') {
      return parsePasteList(pasteText).slice(0, 8);
    }
    if (!mapping.phone) return [];
    return applyColumnMapping(csvHeaders, csvRows.slice(0, 8), mapping, {
      includeUnmapped,
    });
  }, [mode, pasteText, mapping, csvHeaders, csvRows, includeUnmapped]);

  const assignmentReady =
    isAgent ||
    assignmentMode === 'unassigned' ||
    (assignmentMode === 'single' && !!assignedUserId) ||
    (assignmentMode === 'auto' && assigneeUserIds.length >= 2);

  const canVerify =
    assignmentReady &&
    (mode === 'paste'
      ? pasteText.trim().length > 0
      : !!mapping.phone && csvRows.length > 0);

  const buildRows = (): MappedLeadRow[] => {
    if (mode === 'paste') return parsePasteList(pasteText);
    if (!mapping.phone) return [];
    return applyColumnMapping(csvHeaders, csvRows, mapping, { includeUnmapped });
  };

  const handleVerify = async () => {
    const rows = buildRows();
    if (rows.length === 0) {
      notifications.show({
        title: t('webSales.leadImport.noContacts'),
        message:
          mode === 'paste'
            ? t('webSales.leadImport.pasteLike')
            : t('webSales.leadImport.mapPhone'),
        color: 'warning',
      });
      return;
    }

    if (rows.length > 1000000) {
      notifications.show({
        title: t('webSales.leadImport.tooMany'),
        message: t('webSales.leadImport.tooManyMsg'),
        color: 'danger',
      });
      return;
    }

    abortInFlight();
    const ac = new AbortController();
    requestAbortRef.current = ac;
    setVerifying(true);
    try {
      const payload = {
        segmentId: segmentId || undefined,
        stageId: stageId || undefined,
        assignmentMode: isAgent ? undefined : assignmentMode,
        assignedUserId:
          !isAgent && assignmentMode === 'single'
            ? assignedUserId || undefined
            : undefined,
        assigneeUserIds:
          !isAgent && assignmentMode === 'auto' ? assigneeUserIds : undefined,
        assignStrategy:
          !isAgent && assignmentMode === 'auto' ? assignStrategy : undefined,
        reassignDuplicates: !isAgent && reassignDuplicates,
        defaultCountryCode: countryCode,
        dryRun: true,
        skipDuplicates: true,
        asCustomer,
        totalRows: rows.length,
      };
      const session = await api.post<{ id: string; chunkSize: number }>('/leads/import-jobs', payload, { signal: ac.signal });
      for (let offset = 0, index = 0; offset < rows.length; offset += session.chunkSize, index++) {
        if (ac.signal.aborted) return;
        const uploaded = await api.put<{ uploaded: number; total: number }>(`/leads/import-jobs/${session.id}/chunks/${index}`, {
          rows: rows.slice(offset, offset + session.chunkSize).map(toImportPayload),
        }, { signal: ac.signal });
        if (ac.signal.aborted) return;
        setUploadProgress(uploaded);
      }
      if (ac.signal.aborted) return;
      rememberJob(session.id, 'verify');
      setStep('job');
      await api.post(`/leads/import-jobs/${session.id}/verify`, {}, { signal: ac.signal });
    } catch (err: any) {
      if (isAbortError(err) || ac.signal.aborted) return;
      notifications.show({
        title: t('webSales.leadImport.verifyFailed'),
        message: err?.message || err?.response?.data?.message || t('webSales.leadImport.analyzeFailed'),
        color: 'danger',
      });
    } finally {
      if (!ac.signal.aborted) setVerifying(false);
    }
  };

  const handleImport = async () => {
    if (!job) return;
    abortInFlight();
    const ac = new AbortController();
    requestAbortRef.current = ac;
    setImporting(true);
    rememberJob(job.id, 'import');
    setStep('job');
    try {
      await api.post(`/leads/import-jobs/${job.id}/commit`, {}, { signal: ac.signal });
    } catch (err: any) {
      if (isAbortError(err) || ac.signal.aborted) return;
      notifications.show({ title: t('webSales.leadImport.startFailed'), message: err?.message || t('webSales.leadImport.startFailedMsg'), color: 'danger' });
    } finally {
      if (!ac.signal.aborted) setImporting(false);
    }
  };

  const startAgain = () => {
    localStorage.removeItem(storageKey);
    reset();
    onSuccess();
  };

  const statusColor = (status: ImportPreviewRow['status']) => {
    switch (status) {
      case 'ready':
        return 'success';
      case 'will_mark_customer':
        return 'primary';
      case 'duplicate':
      case 'duplicate_in_file':
        return 'caution';
      case 'invalid':
        return 'danger';
      default:
        return 'neutral';
    }
  };

  const setMap = (key: keyof ColumnMapping, value: string | null) => {
    setMapping((m) => ({ ...m, [key]: value }));
  };

  const showExtractedCol = includeUnmapped;

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={
        <Text fw={700} style={{ fontFamily: 'inherit' }}>
          {step === 'done' ? t('webSales.leadImport.importComplete') : t('webSales.leadImport.importLeads')}
        </Text>
      }
      size="90vw"
      styles={{
        content: {
          background: 'var(--color-bg-card)',
          color: 'var(--color-text-primary)',
          border: '1px solid var(--color-border-default)',
        },
        header: {
          background: 'var(--color-bg-card)',
          color: 'var(--color-text-primary)',
        },
      }}
    >
      {step === 'job' && job && (
        <Stack gap="md">
          <Text fw={600}>
            {jobStatus?.state === 'failed' ? t('webSales.leadImport.stopped') : job.phase === 'verify' ? t('webSales.leadImport.checking') : t('webSales.leadImport.importing')}
          </Text>
          <Progress value={Math.min(100, ((jobStatus?.progress?.processed ?? 0) / (jobStatus?.total || 1)) * 100)} animated={!['failed', 'completed'].includes(jobStatus?.state ?? '')} />
          <Text size="sm">
            {t('webSales.leadImport.rowsProcessed', { done: (jobStatus?.progress?.processed ?? 0).toLocaleString('en-IN'), total: (jobStatus?.total ?? 0).toLocaleString('en-IN') })}
            {job.phase === 'import' && ` · ${t('webSales.leadImport.nCreated', { n: (jobStatus?.progress?.created ?? 0).toLocaleString('en-IN') })}`}
          </Text>
          <Text size="sm" c="dimmed">
            {jobStatus?.state === 'waiting' ? `${t('webSales.leadImport.queued')} ` : ''}
            {t('webSales.leadImport.canClose')}
          </Text>
          {jobStatus?.error && <Alert color="danger">{jobStatus.error}</Alert>}
          {jobStatusError && <Alert color="warning">{t('webSales.leadImport.refreshFailed')}</Alert>}
          {jobStatus?.state === 'uploading' && (
            <Button onClick={async () => {
              try {
                await api.post(`/leads/import-jobs/${job.id}/${job.phase === 'verify' ? 'verify' : 'commit'}`);
              } catch (error) {
                notifications.show({ title: t('webSales.leadImport.couldNotStart'), message: error instanceof Error ? error.message : t('app.tryAgain'), color: 'danger' });
              }
            }}>{job.phase === 'verify' ? t('webSales.leadImport.startVerification') : t('webSales.leadImport.startImport')}</Button>
          )}
          <Group justify="space-between">
            {(jobStatus?.state === 'failed' || (jobStatusError as { status?: number } | null)?.status === 404) && <Button variant="light" onClick={startAgain}>{t('webSales.leadImport.uploadAnother')}</Button>}
            <Button variant="outline" onClick={onClose}>{t('app.close')}</Button>
          </Group>
        </Stack>
      )}

      {step === 'input' && (
        <fieldset disabled={verifying} style={{ border: 0, padding: 0, margin: 0 }}>
        <Stack gap="md">
          {uploadProgress && verifying && (
            <Stack gap="xs">
              <Text size="sm">{t('webSales.leadImport.uploadingN', { done: uploadProgress.uploaded.toLocaleString('en-IN'), total: uploadProgress.total.toLocaleString('en-IN') })}</Text>
              <Progress value={100 * uploadProgress.uploaded / uploadProgress.total} animated />
              <Text size="xs" c="dimmed">{t('webSales.leadImport.keepOpen')}</Text>
            </Stack>
          )}
          <SegmentedControl
            value={mode}
            onChange={(v) => setMode(v as ImportMode)}
            data={[
              {
                label: (
                  <Group gap={6} justify="center">
                    <IconList size={14} />
                    <span>{t('webSales.leadImport.pasteList')}</span>
                  </Group>
                ),
                value: 'paste',
              },
              {
                label: (
                  <Group gap={6} justify="center">
                    <IconFileSpreadsheet size={14} />
                    <span>{t('webSales.leadImport.csvUpload')}</span>
                  </Group>
                ),
                value: 'csv',
              },
            ]}
            fullWidth
          />

          {mode === 'paste' ? (
            <Stack gap="xs">
              <Textarea
                label={t('webSales.leadImport.enterNames')}
                description={t('webSales.leadImport.enterNamesHint')}
                placeholder={
                  '9876543210, 9123456780, 9988776655\n\nRahul Sharma 918347412540\nPriya Patel 9876543210'
                }
                minRows={8}
                value={pasteText}
                onChange={(e) => setPasteText(e.currentTarget.value)}
                styles={{
                  input: { fontFamily: 'monospace', fontSize: 13 },
                }}
              />
              {localMappedPreview.length > 0 && (
                <Alert color="neutral" variant="light" title={t('webSales.leadImport.quickPeek')}>
                  <Text size="xs" c="dimmed">
                    {localMappedPreview
                      .map((r) => `${r.name || t('webSales.leadImport.noName')} → ${r.phone}`)
                      .join(' · ')}
                    {parsePasteList(pasteText).length > 8 ? ' …' : ''}
                  </Text>
                </Alert>
              )}
            </Stack>
          ) : (
            <Stack gap="sm">
              <Group>
                <FileButton onChange={handleCsvFile} accept=".csv,text/csv">
                  {(props) => (
                    <Button
                      {...props}
                      variant="light"
                      color="primary"
                      leftSection={<IconUpload size={16} />}
                    >
                      {csvFileName || t('webSales.leadImport.chooseCsv')}
                    </Button>
                  )}
                </FileButton>
                <Button
                  variant="subtle"
                  color="neutral"
                  leftSection={<IconDownload size={16} />}
                  onClick={downloadSampleCsv}
                >
                  {t('webSales.leadImport.sampleFile')}
                </Button>
              </Group>

              {csvHeaders.length > 0 && (
                <>
                  <Alert color="primary" variant="light" title={t('webSales.leadImport.columnMapping')}>
                    <Text size="sm">
                      {t('webSales.leadImport.analyzed', { file: csvFileName || '', n: csvRows.length })}
                    </Text>
                    <Text size="sm" mt={6}>
                      <strong>{t('webSales.leadImport.leadType')}</strong> = {t('webSales.leadImport.leadTypeExplain')}{' '}
                      <strong>{t('webSales.leadImport.businessType')}</strong> = {t('webSales.leadImport.businessTypeExplain')}
                    </Text>
                  </Alert>

                  <Group grow>
                    <Select
                      label={t('webSales.leadImport.phoneCol')}
                      description={t('webSales.leadImport.phoneColHint')}
                      data={headerOptions}
                      value={mapping.phone}
                      onChange={(v) => setMap('phone', v)}
                      required
                      placeholder={t('webSales.leadImport.selectPhoneCol')}
                      comboboxProps={SELECT_COMBO}
                    />
                    <Select
                      label={t('webSales.leadImport.nameCol')}
                      description={t('webSales.leadImport.nameColHint')}
                      data={headerOptions}
                      value={mapping.name}
                      onChange={(v) => setMap('name', v)}
                      clearable
                      placeholder={t('app.optional')}
                      comboboxProps={SELECT_COMBO}
                    />
                  </Group>
                  <Group grow>
                    <Select
                      label={t('webSales.leadImport.countryCol')}
                      description={t('webSales.leadImport.countryColHint')}
                      data={headerOptions}
                      value={mapping.country}
                      onChange={(v) => setMap('country', v)}
                      clearable
                      placeholder={t('app.optional')}
                      comboboxProps={SELECT_COMBO}
                    />
                    <Select
                      label={t('webSales.leadImport.emailCol')}
                      description={t('webSales.leadImport.emailColHint')}
                      data={headerOptions}
                      value={mapping.email}
                      onChange={(v) => setMap('email', v)}
                      clearable
                      placeholder={t('app.optional')}
                      comboboxProps={SELECT_COMBO}
                    />
                  </Group>
                  <Select
                    label={t('webSales.leadImport.companyCol')}
                    description={t('webSales.leadImport.companyColHint')}
                    data={headerOptions}
                    value={mapping.company}
                    onChange={(v) => setMap('company', v)}
                    clearable
                    placeholder={t('app.optional')}
                    comboboxProps={SELECT_COMBO}
                  />

                  <Text size="sm" fw={600}>
                    {t('webSales.leadImport.typeLocProduct')}
                  </Text>
                  <Select
                    label={t('webSales.leadImport.leadTypeCol')}
                    description={t('webSales.leadImport.leadTypeColHint')}
                    data={headerOptions}
                    value={mapping.segment}
                    onChange={(v) => setMap('segment', v)}
                    clearable
                    placeholder={t('webSales.leadImport.leadTypeColPh')}
                    comboboxProps={SELECT_COMBO}
                  />
                  <Group grow>
                    <Select
                      label={t('webSales.leadImport.cityCol')}
                      description={t('webSales.leadImport.cityColHint')}
                      data={headerOptions}
                      value={mapping.city}
                      onChange={(v) => setMap('city', v)}
                      clearable
                      placeholder={t('app.optional')}
                      comboboxProps={SELECT_COMBO}
                    />
                    <Select
                      label={t('webSales.leadImport.stateCol')}
                      description={t('webSales.leadImport.stateColHint')}
                      data={headerOptions}
                      value={mapping.state}
                      onChange={(v) => setMap('state', v)}
                      clearable
                      placeholder={t('app.optional')}
                      comboboxProps={SELECT_COMBO}
                    />
                  </Group>
                  <Select
                    label={t('webSales.leadImport.productCol')}
                    description={t('webSales.leadImport.productColHint')}
                    data={headerOptions}
                    value={mapping.product}
                    onChange={(v) => setMap('product', v)}
                    clearable
                    placeholder={t('app.optional')}
                    comboboxProps={SELECT_COMBO}
                  />
                  <Select
                    label={t('webSales.leadImport.businessTypeCol')}
                    description={t('webSales.leadImport.businessTypeColHint')}
                    data={headerOptions}
                    value={mapping.businessType}
                    onChange={(v) => setMap('businessType', v)}
                    clearable
                    placeholder={t('app.optional')}
                    comboboxProps={SELECT_COMBO}
                  />

                  <Checkbox
                    label={t('webSales.leadImport.leftover')}
                    description={
                      leftoverHeaders.length > 0
                        ? t('webSales.leadImport.leftoverHint', { cols: leftoverHeaders.join(', ') })
                        : t('webSales.leadImport.allMapped')
                    }
                    checked={includeUnmapped}
                    onChange={(e) =>
                      setIncludeUnmapped(e.currentTarget.checked)
                    }
                  />

                  {localMappedPreview.length > 0 && (
                    <>
                      <Text size="sm" fw={600}>
                        {t('webSales.leadImport.previewFirstN', { n: localMappedPreview.length })}
                      </Text>
                      <ScrollArea h={220} type="scroll">
                        <Table striped highlightOnHover withTableBorder style={{ minWidth: 1100 }}>
                          <Table.Thead>
                            <Table.Tr>
                              <Table.Th>{t('app.name')}</Table.Th>
                              <Table.Th>{t('app.phone')}</Table.Th>
                              <Table.Th>{t('webSales.customers.email')}</Table.Th>
                              <Table.Th>{t('webSales.customers.company')}</Table.Th>
                              <Table.Th>{t('webSales.leadImport.leadType')}</Table.Th>
                              <Table.Th>{t('webSales.leadImport.city')}</Table.Th>
                              <Table.Th>{t('webSales.leadImport.state')}</Table.Th>
                              <Table.Th>{t('webSales.leadImport.product')}</Table.Th>
                              <Table.Th>{t('webSales.leadImport.businessType')}</Table.Th>
                              {includeUnmapped && <Table.Th>{t('webSales.leadImport.extractedData')}</Table.Th>}
                            </Table.Tr>
                          </Table.Thead>
                          <Table.Tbody>
                            {localMappedPreview.map((row, i) => (
                              <Table.Tr key={i}>
                                <Table.Td>{dash(row.name)}</Table.Td>
                                <Table.Td>{dash(row.phone)}</Table.Td>
                                <Table.Td>{dash(row.email)}</Table.Td>
                                <Table.Td>{dash(row.company)}</Table.Td>
                                <Table.Td>{dash(row.segment)}</Table.Td>
                                <Table.Td>{dash(row.city)}</Table.Td>
                                <Table.Td>{dash(row.state)}</Table.Td>
                                <Table.Td>{dash(row.product)}</Table.Td>
                                <Table.Td>{dash(row.businessType)}</Table.Td>
                                {includeUnmapped && (
                                  <Table.Td>
                                    {row.extraFields ? (
                                      <Code
                                        block
                                        style={{
                                          fontSize: 11,
                                          maxWidth: 280,
                                          whiteSpace: 'pre-wrap',
                                        }}
                                      >
                                        {JSON.stringify(
                                          { unmapped: row.extraFields },
                                          null,
                                          2,
                                        )}
                                      </Code>
                                    ) : (
                                      '—'
                                    )}
                                  </Table.Td>
                                )}
                              </Table.Tr>
                            ))}
                          </Table.Tbody>
                        </Table>
                      </ScrollArea>
                    </>
                  )}

                  {!mapping.phone && (
                    <Alert
                      color="warning"
                      icon={<IconAlertTriangle size={16} />}
                      title={t('webSales.leadImport.phoneRequired')}
                    >
                      {t('webSales.leadImport.phoneRequiredHint')}
                    </Alert>
                  )}
                </>
              )}
            </Stack>
          )}

          <Select
            label={t('webSales.leadImport.defaultLeadType')}
            description={t('webSales.leadImport.defaultLeadTypeHint')}
            placeholder={t('webSales.leadImport.defaultLeadTypePh')}
            data={segmentOptions}
            value={segmentId}
            onChange={setSegmentId}
            clearable
            searchable
            nothingFoundMessage={t('webSales.leadImport.noLeadTypes')}
            comboboxProps={SELECT_COMBO}
          />

          <Group grow>
            <Select
              label={t('webSales.leadImport.defaultCountry')}
              description={t('webSales.leadImport.defaultCountryHint')}
              data={COUNTRY_CODES}
              value={countryCode}
              onChange={(v) => setCountryCode(v || '91')}
              comboboxProps={SELECT_COMBO}
            />
            <Select
              label={t('webSales.leadImport.pipelineStage')}
              description={t('webSales.leadImport.pipelineStageHint')}
              placeholder={t('webSales.leadImport.defaultFirstStage')}
              data={stages}
              value={stageId}
              onChange={setStageId}
              clearable
              disabled={asCustomer}
              comboboxProps={SELECT_COMBO}
            />
          </Group>

          {!isAgent && (
            <Stack gap="xs">
              <Text size="sm" fw={600} id="assignment-mode-label">
                {t('webSales.leadImport.assignment')}
              </Text>
              <SegmentedControl
                aria-labelledby="assignment-mode-label"
                value={assignmentMode}
                onChange={(v) =>
                  setAssignmentMode(v as 'unassigned' | 'single' | 'auto')
                }
                data={[
                  { value: 'unassigned', label: t('webSales.leadImport.unassignedPool') },
                  { value: 'single', label: t('webSales.leadImport.oneAgent') },
                  { value: 'auto', label: t('webSales.leadImport.autoAssign') },
                ]}
              />
              {assignmentMode === 'unassigned' && (
                <Text size="xs" c="dimmed">
                  {t('webSales.leadImport.unassignedHint')}
                </Text>
              )}
              {assignmentMode === 'single' && (
                <Select
                  label={t('webSales.leadImport.assignToAgent')}
                  placeholder={t('webSales.leadImport.chooseAgent')}
                  data={salesUsers}
                  value={assignedUserId}
                  onChange={setAssignedUserId}
                  searchable
                  comboboxProps={SELECT_COMBO}
                />
              )}
              {assignmentMode === 'auto' && (
                <>
                  <MultiSelect
                    label={t('webSales.leadImport.salesAgents')}
                    description={t('webSales.leadImport.salesAgentsHint')}
                    placeholder={t('webSales.routing.pickAgents')}
                    data={salesUsers}
                    value={assigneeUserIds}
                    onChange={setAssigneeUserIds}
                    searchable
                    comboboxProps={SELECT_COMBO}
                  />
                  <Select
                    label={t('webSales.leadImport.splitMethod')}
                    data={[
                      { value: 'round_robin', label: t('webSales.routing.roundRobin') },
                      {
                        value: 'least_open',
                        label: t('webSales.leadImport.leastOpen'),
                      },
                    ]}
                    value={assignStrategy}
                    onChange={(v) =>
                      setAssignStrategy(
                        (v as 'round_robin' | 'least_open') || 'round_robin',
                      )
                    }
                    comboboxProps={SELECT_COMBO}
                  />
                </>
              )}
              <Checkbox
                label={t('webSales.leadImport.reassignDup')}
                description={t('webSales.leadImport.reassignDupHint')}
                checked={reassignDuplicates}
                onChange={(e) =>
                  setReassignDuplicates(e.currentTarget.checked)
                }
              />
            </Stack>
          )}

          <Checkbox
            label={t('webSales.leadImport.asCustomer')}
            description={t('webSales.leadImport.asCustomerHint')}
            checked={asCustomer}
            onChange={(e) => setAsCustomer(e.currentTarget.checked)}
          />

          <Group justify="flex-end" mt="sm">
            <Button variant="outline" color="neutral" onClick={onClose}>
              {t('webSales.leadImport.dismiss')}
            </Button>
            <Button
              color="primary"
              disabled={!canVerify}
              loading={verifying}
              onClick={handleVerify}
              leftSection={verifying ? <Loader size={14} /> : <IconCheck size={16} />}
            >
              {t('webSales.leadImport.verify')}
            </Button>
          </Group>
        </Stack>
        </fieldset>
      )}

      {step === 'preview' && result && (
        <Stack gap="md">
          <Group gap="xs">
            <Badge color="success" variant="light">
              {t('webSales.leadImport.nReady', { n: result.summary.ready })}
            </Badge>
            <Badge color="caution" variant="light">
              {t('webSales.leadImport.nDuplicates', { n: result.summary.duplicate + result.summary.duplicateInFile })}
            </Badge>
            <Badge color="danger" variant="light">
              {t('webSales.leadImport.nInvalid', { n: result.summary.invalid })}
            </Badge>
            <Badge color="primary" variant="light">
              {t('webSales.leadImport.leadType')}: {result.summary.segmentLabel}
            </Badge>
            {(result.summary.segmentsCreated ?? 0) > 0 && (
              <Badge color="primary" variant="light">
                {t('webSales.leadImport.nNewTypes', { n: result.summary.segmentsCreated ?? 0 })}
              </Badge>
            )}
          </Group>

          <Text size="sm" c="dimmed">
            {asCustomer
              ? t('webSales.leadImport.dryRunCustomers', { n: result.summary.willCreate })
              : t('webSales.leadImport.dryRunLeads', { n: result.summary.willCreate })}
          </Text>

          {asCustomer && (
            <Alert color="primary" variant="light" title={t('webSales.leadImport.asCustomersTitle')}>
              {t('webSales.leadImport.asCustomersBody')}
            </Alert>
          )}

          <ScrollArea h={360} type="scroll">
            <Table striped highlightOnHover withTableBorder style={{ minWidth: 1400 }}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>#</Table.Th>
                  <Table.Th>{t('app.name')}</Table.Th>
                  <Table.Th>{t('app.phone')}</Table.Th>
                  <Table.Th>{t('webSales.customers.email')}</Table.Th>
                  <Table.Th>{t('webSales.customers.company')}</Table.Th>
                  <Table.Th>{t('webSales.leadImport.leadType')}</Table.Th>
                  <Table.Th>{t('webSales.leadImport.city')}</Table.Th>
                  <Table.Th>{t('webSales.leadImport.state')}</Table.Th>
                  <Table.Th>{t('webSales.leadImport.product')}</Table.Th>
                  <Table.Th>{t('webSales.leadImport.businessType')}</Table.Th>
                  {showExtractedCol && <Table.Th>{t('webSales.leadImport.extractedData')}</Table.Th>}
                  <Table.Th>{t('webSales.leadImport.assign')}</Table.Th>
                  <Table.Th>{t('app.status')}</Table.Th>
                  <Table.Th>{t('webSales.leadImport.note')}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {result.preview.map((row) => {
                  const json = extractedJsonPreview(row.extractedData);
                  return (
                    <Table.Tr key={row.index}>
                      <Table.Td>{row.index + 1}</Table.Td>
                      <Table.Td>{row.name}</Table.Td>
                      <Table.Td>{dash(row.phone)}</Table.Td>
                      <Table.Td>{dash(row.email)}</Table.Td>
                      <Table.Td>{dash(row.company)}</Table.Td>
                      <Table.Td>
                        {dash(row.segmentLabel || row.leadType)}
                        {row.segmentIsNew ? (
                          <Badge size="xs" color="primary" variant="light" ml={6}>
                            {t('webSales.leadImport.new')}
                          </Badge>
                        ) : null}
                      </Table.Td>
                      <Table.Td>{dash(row.city)}</Table.Td>
                      <Table.Td>{dash(row.state)}</Table.Td>
                      <Table.Td>{dash(row.product)}</Table.Td>
                      <Table.Td>{dash(row.businessType)}</Table.Td>
                      {showExtractedCol && (
                        <Table.Td>
                          {json ? (
                            <Code
                              block
                              style={{
                                fontSize: 11,
                                maxWidth: 320,
                                maxHeight: 140,
                                overflow: 'auto',
                                whiteSpace: 'pre-wrap',
                              }}
                            >
                              {json}
                            </Code>
                          ) : (
                            '—'
                          )}
                        </Table.Td>
                      )}
                      <Table.Td>
                        {row.willAssignTo ? (
                          <Text size="xs">{row.willAssignTo.name}</Text>
                        ) : row.willStayUnassigned ? (
                          <Badge size="xs" color="neutral" variant="light">
                            {t('webSales.leadImport.unassigned')}
                          </Badge>
                        ) : (
                          '—'
                        )}
                      </Table.Td>
                      <Table.Td>
                        <Badge size="sm" color={statusColor(row.status)} variant="light">
                          {t(`webSales.leadImport.st_${row.status}` as AppKey)}
                        </Badge>
                      </Table.Td>
                      <Table.Td>
                        <Text size="xs" c="dimmed">
                          {row.reason || '—'}
                        </Text>
                      </Table.Td>
                    </Table.Tr>
                  );
                })}
              </Table.Tbody>
            </Table>
          </ScrollArea>

          {result.previewTruncated && (
            <Text size="xs" c="dimmed">
              {t('webSales.leadImport.first200', { n: result.summary.total })}
            </Text>
          )}

          <Divider />

          <Group justify="space-between">
            <Button variant="subtle" color="neutral" onClick={() => { localStorage.removeItem(storageKey); setJob(null); setUploadProgress(null); setStep('input'); }}>
              {t('app.back')}
            </Button>
            <Group>
              <Button variant="outline" color="neutral" onClick={onClose}>
                {t('app.cancel')}
              </Button>
              <Button
                color="primary"
                loading={importing}
                disabled={result.summary.willCreate === 0}
                onClick={handleImport}
              >
                {t('webSales.leadImport.importNLeads', { n: result.summary.willCreate })}
              </Button>
            </Group>
          </Group>
        </Stack>
      )}

      {step === 'done' && result && (
        <Stack gap="md">
          <Alert color="success" icon={<IconCheck size={18} />} title={asCustomer ? t('webSales.leadImport.customersImported') : t('webSales.leadImport.leadsImported')}>
            {t('webSales.leadImport.created')} <strong>{result.summary.created}</strong>{' '}
            {asCustomer ? t('webSales.leadImport.customersWord') : t('webSales.leadImport.leadsWord')}
            {result.summary.segmentLabel
              ? <> — {t('webSales.leadImport.leadType')}: <strong>{result.summary.segmentLabel}</strong></>
              : null}
            .
            {result.summary.duplicate > 0 &&
              ` ${t('webSales.leadImport.skippedN', { n: result.summary.duplicate })}`}
            {(result.summary.segmentsCreated ?? 0) > 0 &&
              ` ${t('webSales.leadImport.createdTypesN', { n: result.summary.segmentsCreated ?? 0 })}`}
            {result.summary.assignmentMode === 'unassigned' &&
              ` ${t('webSales.leadImport.inUnassignedPool')}`}
          </Alert>
          <Group justify="flex-end">
            <Anchor
              component={Link}
              href="/dashboard/team?tab=people"
              size="sm"
              onClick={onClose}
            >
              {t('webSales.leadImport.viewReport')}
            </Anchor>
            <Button color="primary" onClick={onClose}>
              {t('app.done')}
            </Button>
          </Group>
        </Stack>
      )}
    </Modal>
  );
}
