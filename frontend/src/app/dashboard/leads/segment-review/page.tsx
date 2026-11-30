'use client';

import React, { useEffect, useState } from 'react';
import {
  Title,
  Text,
  Button,
  Group,
  Stack,
  Card,
  Badge,
  Loader,
  Select,
  Tabs,
  Table,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  IconUserQuestion,
  IconCheck,
  IconMessageCircle,
  IconMoodSmile,
} from '@tabler/icons-react';
import { useRouter } from 'next/navigation';
import api from '@/utils/api';
import { useT } from '@/i18n/app';
import { useMcpHintsTab } from '@/components/mcp-hints/currentTab';
import { usePermissions } from '@/hooks/usePermissions';

/**
 * Customer type review. Two queues from GET /leads?segmentReview=…:
 *  - provisional: the AI's guess sat between the provisional and auto-apply thresholds ("Likely");
 *  - conflict: the AI read the chat as a different type than a staff label / tag implies.
 * Every action goes through PATCH /leads/:id/nurture (LeadsService.updateNurtureFields): a type set
 * here is a staff decision the AI never changes again; corrections are logged for the classifier.
 */

interface ReviewLead {
  id: string;
  name: string;
  phone: string | null;
  conversationId: string | null;
  segment: {
    id: string;
    slug: string;
    label: string;
    source?: string | null;
    confidence?: number | null;
    evidence?: string | null;
    review?: 'provisional' | 'conflict' | null;
    aiSuggestion?: { slug: string; segmentId: string; label: string | null; confidence: number; evidence: string | null } | null;
    candidate?: { slug: string; confidence: number } | null;
  } | null;
}

interface SegmentOption {
  id: string;
  slug?: string;
  label: string;
}

type ReviewTab = 'provisional' | 'conflict';

export default function SegmentReviewPage() {
  const { t } = useT();
  const { userRole, isSuperAdmin } = usePermissions();
  const canUnlock = isSuperAdmin || ['owner', 'admin'].includes(userRole || '');
  const [tab, setTab] = useState<ReviewTab>('provisional');
  useMcpHintsTab(tab);
  const [leads, setLeads] = useState<ReviewLead[]>([]);
  const [segments, setSegments] = useState<SegmentOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [drafts, setDrafts] = useState<Record<string, string | null>>({});
  const [savingId, setSavingId] = useState<string | null>(null);

  const router = useRouter();

  async function fetchLeads(which: ReviewTab) {
    try {
      setLoading(true);
      const res: any = await api.get('/leads', { segmentReview: which, limit: 50 });
      setLeads(res?.items || []);
    } catch {
      notifications.show({
        title: t('app.failed'),
        message: t('webSales.leads.segReviewLoadFailed'),
        color: 'danger',
      });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    fetchLeads(tab);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  useEffect(() => {
    api
      .get<SegmentOption[]>('/v1/nurture/vocab/segments')
      .then((res) => setSegments(Array.isArray(res) ? res : []))
      .catch(() => {
        // Non-fatal — the "correct to a different type" dropdown just stays empty.
      });
  }, []);

  const labelOf = (segmentId: string | null | undefined, fallback: string | null | undefined) =>
    segments.find((s) => s.id === segmentId)?.label ?? fallback ?? '—';

  const draftFor = (leadId: string, currentSegmentId: string | null) =>
    drafts[leadId] !== undefined ? drafts[leadId] : currentSegmentId;

  const act = async (lead: ReviewLead, body: Record<string, unknown>, message: string) => {
    setSavingId(lead.id);
    try {
      await api.patch(`/leads/${lead.id}/nurture`, body);
      notifications.show({ title: t('app.saved'), message, color: 'success' });
      setLeads((prev) => prev.filter((l) => l.id !== lead.id));
    } catch {
      notifications.show({ title: t('app.failed'), message: t('app.notSaved'), color: 'danger' });
    } finally {
      setSavingId(null);
    }
  };

  const handleSave = (lead: ReviewLead) => {
    const segmentId = draftFor(lead.id, lead.segment?.id ?? null);
    const same = segmentId === (lead.segment?.id ?? null);
    return act(lead, { segmentId }, same ? t('webSales.leads.segConfirmed') : t('webSales.leads.segCorrected'));
  };

  const rows = leads.map((lead) => {
    const draftSegmentId = draftFor(lead.id, lead.segment?.id ?? null);
    const isCorrecting = draftSegmentId !== (lead.segment?.id ?? null);
    const busy = savingId === lead.id;
    const guess =
      tab === 'conflict'
        ? lead.segment?.aiSuggestion
          ? `${labelOf(lead.segment.aiSuggestion.segmentId, lead.segment.aiSuggestion.label ?? lead.segment.aiSuggestion.slug)} (${lead.segment.aiSuggestion.confidence.toFixed(2)})`
          : '—'
        : lead.segment?.candidate
          ? `${lead.segment.candidate.slug} (${lead.segment.candidate.confidence.toFixed(2)})`
          : '—';
    const evidence =
      tab === 'conflict' ? lead.segment?.aiSuggestion?.evidence : lead.segment?.evidence;
    return (
      <Table.Tr key={lead.id}>
        <Table.Td>
          <Stack gap={2}>
            <Text size="sm" fw={600}>{lead.name || t('webSales.leads.unknownLead')}</Text>
            <Text size="xs" c="dimmed">{lead.phone || t('webSales.leads.noPhone')}</Text>
            {lead.conversationId && (
              <Button
                variant="subtle"
                size="compact-xs"
                leftSection={<IconMessageCircle size={12} />}
                onClick={() => router.push(`/dashboard/inbox?conversationId=${lead.conversationId}`)}
              >
                {t('webSales.leads.viewConversation')}
              </Button>
            )}
          </Stack>
        </Table.Td>
        <Table.Td>
          <Group gap={6}>
            <Badge variant="light" color="info" style={{ textTransform: 'none' }}>{lead.segment?.label ?? '—'}</Badge>
            {lead.segment?.source === 'human' && (
              <Badge variant="outline" color="neutral" style={{ textTransform: 'none' }}>{t('webSales.leadDetail.segmentByStaff')}</Badge>
            )}
          </Group>
        </Table.Td>
        <Table.Td><Text size="sm">{guess}</Text></Table.Td>
        <Table.Td>
          <Text size="sm">{typeof lead.segment?.confidence === 'number' ? lead.segment.confidence.toFixed(2) : '—'}</Text>
        </Table.Td>
        <Table.Td>
          <Text size="xs" c="dimmed" lineClamp={2}>{evidence || '—'}</Text>
        </Table.Td>
        <Table.Td>
          <Stack gap={6}>
            <Group gap={6} align="flex-end">
              <Select
                size="xs"
                placeholder={t('webSales.leads.selectSegment')}
                searchable
                data={segments.map((s) => ({ value: s.id, label: s.label }))}
                value={draftSegmentId}
                onChange={(value) => setDrafts((prev) => ({ ...prev, [lead.id]: value }))}
                style={{ minWidth: 180 }}
              />
              <Button
                size="xs"
                color={isCorrecting ? 'info' : 'success'}
                leftSection={<IconCheck size={14} />}
                loading={busy}
                onClick={() => handleSave(lead)}
              >
                {isCorrecting ? t('webSales.leads.saveCorrection') : t('webSales.leads.confirm')}
              </Button>
            </Group>
            <Group gap={6}>
              {tab === 'conflict' && lead.segment?.aiSuggestion && (
                <Button
                  size="compact-xs"
                  variant="light"
                  color="success"
                  loading={busy}
                  onClick={() => act(lead, { segmentId: lead.segment!.aiSuggestion!.segmentId }, t('webSales.leads.segCorrected'))}
                >
                  {t('webSales.leadDetail.segmentAcceptAi')}
                </Button>
              )}
              {tab === 'conflict' && (
                <Button size="compact-xs" variant="light" loading={busy} onClick={() => act(lead, { dismissConflict: true }, t('app.saved'))}>
                  {t('webSales.leadDetail.segmentKeep')}
                </Button>
              )}
              {lead.segment?.source !== 'human' && (
                <Button size="compact-xs" variant="light" color="danger" loading={busy} onClick={() => act(lead, { rejectSegment: true }, t('app.saved'))}>
                  {t('webSales.leadDetail.segmentNotThis')}
                </Button>
              )}
              {lead.segment?.source === 'human' && canUnlock && (
                <Button size="compact-xs" variant="subtle" loading={busy} onClick={() => act(lead, { unlockSegment: true }, t('app.saved'))}>
                  {t('webSales.leadDetail.segmentUnlock')}
                </Button>
              )}
            </Group>
          </Stack>
        </Table.Td>
      </Table.Tr>
    );
  });

  return (
    <Stack gap="xl">
      <Group justify="space-between">
        <div>
          <Title order={2} style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <IconUserQuestion size={28} /> {t('webSales.leads.segReviewTitle')}
          </Title>
          <Text c="dimmed">{t('webSales.leads.segReviewIntro')}</Text>
        </div>
      </Group>

      <Tabs value={tab} onChange={(v) => v && setTab(v as ReviewTab)}>
        <Tabs.List>
          <Tabs.Tab value="provisional">{t('webSales.leads.segReviewTabProvisional')}</Tabs.Tab>
          <Tabs.Tab value="conflict">{t('webSales.leads.segReviewTabConflicts')}</Tabs.Tab>
        </Tabs.List>
      </Tabs>

      {loading ? (
        <Loader mt="xl" />
      ) : leads.length === 0 ? (
        <Card withBorder radius="md" p="xl" ta="center">
          <IconMoodSmile size={48} stroke={1.5} color="var(--mantine-color-neutral-4)" style={{ marginBottom: 16 }} />
          <Title order={3}>{t('webSales.leads.allClear')}</Title>
          <Text c="dimmed">{t('webSales.leads.segReviewEmpty')}</Text>
        </Card>
      ) : (
        <Card withBorder radius="md" p={0}>
          <Table.ScrollContainer minWidth={900}>
            <Table verticalSpacing="sm" highlightOnHover>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('webSales.leads.segReviewLead')}</Table.Th>
                  <Table.Th>{t('webSales.leads.segReviewCurrentType')}</Table.Th>
                  <Table.Th>{t('webSales.leads.segReviewAiGuess')}</Table.Th>
                  <Table.Th>{t('webSales.leads.segReviewConfidence')}</Table.Th>
                  <Table.Th>{t('webSales.leadDetail.segmentEvidence')}</Table.Th>
                  <Table.Th>{t('webSales.leads.segReviewActions')}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>{rows}</Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        </Card>
      )}
    </Stack>
  );
}
