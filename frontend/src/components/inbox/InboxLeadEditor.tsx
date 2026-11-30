'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  Button,
  Group,
  Loader,
  Modal,
  Select,
  SimpleGrid,
  Stack,
  Text,
} from '@mantine/core';
import {
  FieldInput,
  columnValue,
  fromDraft,
  toDraft,
  type LeadColumns,
} from '@/components/leads/LeadFieldsCard';
import {
  LeadFieldValuesService,
  useLeadFields,
  type LeadFieldValue,
} from '@/services/lead-fields.service';
import { notifications } from '@mantine/notifications';
import { IconBan, IconPencil } from '@tabler/icons-react';
import { api } from '@/utils/api';
import { useT, type AppT } from '@/i18n/app';

export type LeadPatch = Partial<{
  name: string;
  email: string | null;
  company: string | null;
  priority: string;
  tags: string[];
}>;

const priorities = (t: AppT) => [
  { value: 'low', label: t('webWork.inboxUi.priorityLow') },
  { value: 'medium', label: t('webWork.inboxUi.priorityMedium') },
  { value: 'high', label: t('webWork.inboxUi.priorityHigh') },
  { value: 'urgent', label: t('webWork.inboxUi.priorityUrgent') },
];

function errorMessage(err: unknown, fallback: string): string {
  const e = err as { response?: { data?: { message?: string } }; message?: string };
  return e?.response?.data?.message || e?.message || fallback;
}

/** Inline priority select for the inbox side panel. */
export function InboxLeadPrioritySelect({
  leadId,
  priority,
  onPatched,
}: {
  leadId: string;
  priority: string;
  onPatched: (patch: LeadPatch) => void;
}) {
  const { t } = useT();
  const [saving, setSaving] = useState(false);
  return (
    <Select
      size="xs"
      value={priority}
      data={priorities(t)}
      allowDeselect={false}
      disabled={saving}
      comboboxProps={{ withinPortal: true }}
      onChange={async (value) => {
        if (!value || value === priority) return;
        setSaving(true);
        try {
          await api.put(`/leads/${leadId}`, { priority: value });
          onPatched({ priority: value });
        } catch (err) {
          notifications.show({
            title: t('webWork.inboxUi.priorityNotSaved'),
            message: errorMessage(err, t('webWork.inboxUi.priorityNotUpdated')),
            color: 'danger',
          });
        } finally {
          setSaving(false);
        }
      }}
    />
  );
}

/** Edit lead info + block contact, from the inbox side panel (as on mobile). */
export function InboxLeadEditor({
  lead,
  conversationId,
  onPatched,
  onBlocked,
}: {
  lead: {
    id: string;
    name: string;
    email: string | null;
    company: string | null;
    tags: string[];
  };
  conversationId: string;
  onPatched: (patch: LeadPatch) => void;
  onBlocked: () => void;
}) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const { data: dictionary } = useLeadFields();
  const fields = useMemo(() => dictionary?.fields || [], [dictionary]);
  // Current values (city, state, …) come from the lead detail, loaded when the form opens.
  const [detail, setDetail] = useState<{ leadFields: LeadFieldValue[]; columns: LeadColumns } | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setDetail(null);
    api
      .get<{ name: string; phone: string | null; email: string | null; company: string | null; leadFields?: LeadFieldValue[] }>(
        `/leads/${lead.id}`,
      )
      .then((res) => {
        if (cancelled) return;
        setDetail({
          leadFields: res.leadFields || [],
          columns: { name: res.name, phone: res.phone, email: res.email, company: res.company },
        });
      })
      .catch(() => {
        if (!cancelled)
          setDetail({
            leadFields: [],
            columns: { name: lead.name, phone: null, email: lead.email, company: lead.company },
          });
      });
    return () => {
      cancelled = true;
    };
  }, [open, lead]);

  const initial = useMemo(() => {
    const out: Record<string, string> = {};
    if (!detail) return out;
    const byKey = new Map(detail.leadFields.map((f) => [f.key, f] as const));
    for (const field of fields) {
      const col = columnValue(field, detail.columns);
      if (col !== undefined) {
        out[field.key] = col ?? '';
        continue;
      }
      const current = byKey.get(field.key);
      out[field.key] = current ? toDraft(field, current.value, current.display) : '';
    }
    return out;
  }, [detail, fields]);

  useEffect(() => setDraft(initial), [initial]);

  const save = async () => {
    const values: Record<string, unknown> = {};
    for (const field of fields) {
      const next = draft[field.key] ?? '';
      if (next.trim() === (initial[field.key] ?? '').trim()) continue;
      values[field.key] = fromDraft(field, next);
    }
    if (!Object.keys(values).length) {
      setOpen(false);
      return;
    }
    setSaving(true);
    try {
      await LeadFieldValuesService.update(lead.id, values);
      const patch: LeadPatch = {};
      for (const field of fields) {
        if (!(field.key in values)) continue;
        const v = values[field.key];
        if (field.storage === 'name' && typeof v === 'string') patch.name = v;
        if (field.storage === 'email') patch.email = (v as string | null) ?? null;
        if (field.storage === 'company') patch.company = (v as string | null) ?? null;
      }
      onPatched(patch);
      setOpen(false);
      notifications.show({
        title: t('webWork.inboxUi.leadUpdated'),
        message: t('webWork.inboxUi.leadSavedAiKeeps'),
        color: 'primary',
      });
    } catch (err) {
      notifications.show({
        title: t('webWork.inboxUi.leadNotSaved'),
        message: errorMessage(err, t('webWork.inboxUi.leadNotUpdated')),
        color: 'danger',
      });
    } finally {
      setSaving(false);
    }
  };

  const [blockOpen, setBlockOpen] = useState(false);
  const [blocking, setBlocking] = useState(false);
  const block = async () => {
    setBlocking(true);
    try {
      try {
        await api.post(`/leads/${lead.id}/block`);
      } catch {
        await api.post(`/inbox/conversations/${conversationId}/block`);
      }
      notifications.show({ title: t('webWork.inboxUi.contactBlocked'), message: lead.name, color: 'primary' });
      setBlockOpen(false);
      onBlocked();
    } catch (err) {
      notifications.show({
        title: t('webWork.inboxUi.blockFailed'),
        message: errorMessage(err, t('webWork.inboxUi.contactNotBlocked')),
        color: 'danger',
      });
    } finally {
      setBlocking(false);
    }
  };

  return (
    <>
      <Group gap={6} grow>
        <Button
          variant="default"
          size="compact-sm"
          leftSection={<IconPencil size={14} />}
          onClick={() => setOpen(true)}
        >
          {t('webWork.inboxUi.editLead')}
        </Button>
        <Button
          variant="subtle"
          color="danger"
          size="compact-sm"
          leftSection={<IconBan size={14} />}
          onClick={() => setBlockOpen(true)}
        >
          {t('webWork.inboxUi.block')}
        </Button>
      </Group>
      <Modal opened={open} onClose={() => setOpen(false)} title={t('webWork.inboxUi.editLead')} centered size="lg">
        <Stack gap="sm">
          {!detail || !fields.length ? (
            <Group justify="center" py="lg">
              <Loader size="sm" />
            </Group>
          ) : (
            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
              {fields.map((field) => (
                <FieldInput
                  key={field.key}
                  field={field}
                  value={draft[field.key] ?? ''}
                  onChange={(v) => setDraft((prev) => ({ ...prev, [field.key]: v }))}
                />
              ))}
            </SimpleGrid>
          )}
          <Text size="xs" c="dimmed">
            {t('webWork.inboxUi.editLeadHint')}
          </Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setOpen(false)}>
              {t('app.cancel')}
            </Button>
            <Button onClick={save} loading={saving} disabled={!detail}>
              {t('app.save')}
            </Button>
          </Group>
        </Stack>
      </Modal>
      <Modal opened={blockOpen} onClose={() => setBlockOpen(false)} title={t('webWork.inboxUi.blockConfirmTitle')} centered>
        <Stack gap="sm">
          <Text size="sm">
            {t('webWork.inboxUi.blockConfirmBody')}
          </Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setBlockOpen(false)}>
              {t('app.cancel')}
            </Button>
            <Button color="danger" onClick={block} loading={blocking}>
              {t('webWork.inboxUi.block')}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </>
  );
}
