'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, Group, Modal, NumberInput, Select, SimpleGrid, Stack, Text, TextInput, Textarea } from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useT } from '@/i18n/app';
import { searchLeads } from '@/components/assistant/leadPicks';
import { TradingService, type TradeProductForm, type TradeRequirement } from '@/services/trading.service';
import { errText } from './trading-format';

const UNITS = ['sqft', 'sqm', 'running ft', 'piece', 'slab', 'block', 'ton', 'box'];
const FORMS: TradeProductForm[] = ['slab', 'tile', 'block', 'other'];

/** "New deal": a customer asked for something; the desk sources it (POST /trading/deals). */
export function NewDealModal({ opened, onClose }: { opened: boolean; onClose: () => void }) {
  const { t } = useT();
  const router = useRouter();
  const qc = useQueryClient();
  const [leadSearch, setLeadSearch] = useState('');
  const [search] = useDebouncedValue(leadSearch, 300);
  const [leadId, setLeadId] = useState<string | null>(null);
  const [req, setReq] = useState<TradeRequirement>({ unit: 'sqft' });
  const [form, setForm] = useState<TradeProductForm | null>('slab');
  const set = (patch: Partial<TradeRequirement>) => setReq((r) => ({ ...r, ...patch }));

  const leads = useQuery({ queryKey: ['trading', 'lead-pick', search], queryFn: () => searchLeads(search, 20), enabled: opened, staleTime: 30_000 });

  const create = useMutation({
    mutationFn: () =>
      TradingService.createDeal({
        customerLeadId: leadId,
        requirement: req,
        items: [
          {
            materialGuess: req.material?.trim() || null,
            qty: req.qty ?? null,
            unit: req.unit || 'sqft',
            spec: { size: req.size || undefined, finish: req.finish || undefined, form: form ?? undefined },
          },
        ],
      }),
    onSuccess: (deal) => {
      notifications.show({ color: 'green', message: t('webTrading.newDeal.created', { n: deal.dealNo }) });
      void qc.invalidateQueries({ queryKey: ['trading'] });
      onClose();
      router.push(`/dashboard/trading/deals/${deal.id}`);
    },
    onError: (err) => notifications.show({ color: 'red', message: errText(err, t) }),
  });

  return (
    <Modal opened={opened} onClose={onClose} title={<Text fw={700}>{t('webTrading.newDeal.title')}</Text>} size="lg">
      <Stack gap="sm">
        <Text size="sm" c="dimmed">
          {t('webTrading.newDeal.hint')}
        </Text>
        <Select
          label={t('webTrading.newDeal.customer')}
          placeholder={t('webTrading.newDeal.customerPh')}
          searchable
          clearable
          searchValue={leadSearch}
          onSearchChange={setLeadSearch}
          value={leadId}
          onChange={setLeadId}
          data={(leads.data ?? []).map((l) => ({ value: l.id, label: l.phone ? `${l.name} · ${l.phone}` : l.name }))}
          nothingFoundMessage={t('app.noResults')}
          filter={({ options }) => options}
        />
        <TextInput label={t('webTrading.field.material')} placeholder={t('webTrading.newDeal.materialPh')} value={req.material ?? ''} onChange={(e) => set({ material: e.currentTarget.value })} required />
        <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
          <TextInput label={t('webTrading.field.size')} value={req.size ?? ''} onChange={(e) => set({ size: e.currentTarget.value })} />
          <TextInput label={t('webTrading.field.thickness')} value={req.thickness ?? ''} onChange={(e) => set({ thickness: e.currentTarget.value })} />
          <TextInput label={t('webTrading.field.finish')} value={req.finish ?? ''} onChange={(e) => set({ finish: e.currentTarget.value })} />
          <NumberInput label={t('webTrading.field.qty')} min={0} value={req.qty ?? ''} onChange={(v) => set({ qty: typeof v === 'number' ? v : undefined })} />
          <Select label={t('webTrading.field.unit')} data={UNITS} value={req.unit ?? 'sqft'} onChange={(v) => set({ unit: v || 'sqft' })} allowDeselect={false} />
          <Select
            label={t('webTrading.field.form')}
            data={FORMS.map((f) => ({ value: f, label: t(`webTrading.form.${f}`) }))}
            value={form}
            onChange={(v) => setForm(v as TradeProductForm | null)}
          />
          <TextInput label={t('webTrading.field.city')} value={req.city ?? ''} onChange={(e) => set({ city: e.currentTarget.value })} />
          <NumberInput label={t('webTrading.field.budget')} min={0} value={req.budget ?? ''} onChange={(v) => set({ budget: typeof v === 'number' ? v : undefined })} />
          <TextInput label={t('webTrading.field.timeline')} value={req.timeline ?? ''} onChange={(e) => set({ timeline: e.currentTarget.value })} />
        </SimpleGrid>
        <Textarea label={t('webTrading.field.notes')} autosize minRows={2} value={req.notes ?? ''} onChange={(e) => set({ notes: e.currentTarget.value })} />
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            {t('app.cancel')}
          </Button>
          <Button loading={create.isPending} disabled={!req.material?.trim()} onClick={() => create.mutate()}>
            {t('webTrading.newDeal.create')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
