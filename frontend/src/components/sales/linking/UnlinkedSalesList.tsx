'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useDebouncedValue } from '@mantine/hooks';
import { Alert, Button, Chip, Group, Loader, Modal, Stack, Text, TextInput } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconSearch } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { readableApiErrorMessage } from '@/utils/api';
import { SALES_KEYS } from '@/services/sales.service';
import { SALE_LINK_KEYS, SaleLinkingService, type UnlinkedSale } from '@/services/sale-linking.service';
import { customerOf, itemsSummary, saleDay, saleMoney } from '@/components/sales/sales-format';
import { SaleLeadSelect } from '@/components/sales/SaleLeadSelect';
import classes from '@/components/sales/sales.module.css';
import { BandBadge, SaleCandidates } from './SaleCandidates';

const PAGE = 30;

/** Unlinked sales the member may see, each with its candidate leads: one tap to link, or create / dismiss. */
export function UnlinkedSalesList() {
  const { t, locale } = useT();
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [debounced] = useDebouncedValue(q, 300);
  const [band, setBand] = useState<string>('');
  const [offset, setOffset] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [other, setOther] = useState<{ sale: UnlinkedSale; leadId: string | null } | null>(null);
  const [create, setCreate] = useState<{ sale: UnlinkedSale; name: string; phone: string; city: string } | null>(null);
  const [notSale, setNotSale] = useState<{ sale: UnlinkedSale; reason: string } | null>(null);

  const filters = { q: debounced.trim() || undefined, band: band || undefined, limit: PAGE, offset };
  const listQ = useQuery({
    queryKey: SALE_LINK_KEYS.unlinked(filters),
    queryFn: () => SaleLinkingService.unlinked(filters),
    retry: false,
  });

  const refresh = () => {
    qc.invalidateQueries({ queryKey: SALE_LINK_KEYS.all });
    qc.invalidateQueries({ queryKey: SALES_KEYS.all });
  };
  const fail = (e: unknown) => notifications.show({ color: 'red', title: t('webSaleLinking.error.title'), message: readableApiErrorMessage(e) });

  const link = useMutation({
    mutationFn: (v: { saleId: string; leadId: string }) => SaleLinkingService.link(v.saleId, v.leadId),
    onMutate: (v) => setBusy(`${v.saleId}:${v.leadId}`),
    onSettled: () => setBusy(null),
    onSuccess: () => {
      notifications.show({ color: 'green', message: t('webSaleLinking.toast.linked') });
      setOther(null);
      refresh();
    },
    onError: fail,
  });
  const rematch = useMutation({
    mutationFn: (v: { saleId: string; useAi: boolean }) => SaleLinkingService.rematch(v.saleId, v.useAi),
    onMutate: (v) => setBusy(`${v.saleId}:match`),
    onSettled: () => setBusy(null),
    onSuccess: refresh,
    onError: fail,
  });
  const makeLead = useMutation({
    mutationFn: (v: { saleId: string; name: string; phone: string; city: string }) =>
      SaleLinkingService.createLead(v.saleId, { name: v.name.trim() || undefined, phone: v.phone.trim() || undefined, city: v.city.trim() || undefined }),
    onSuccess: () => {
      notifications.show({ color: 'green', message: t('webSaleLinking.toast.created') });
      setCreate(null);
      refresh();
    },
    onError: fail,
  });
  const dismiss = useMutation({
    mutationFn: (v: { saleId: string; reason: string }) => SaleLinkingService.notSale(v.saleId, v.reason.trim() || undefined),
    onSuccess: () => {
      notifications.show({ color: 'green', message: t('webSaleLinking.toast.notSale') });
      setNotSale(null);
      refresh();
    },
    onError: fail,
  });

  const rows = listQ.data?.items ?? [];
  const total = listQ.data?.total ?? 0;

  return (
    <Stack gap="sm">
      <Group gap="xs" wrap="wrap">
        <TextInput
          size="xs"
          leftSection={<IconSearch size={14} />}
          placeholder={t('webSaleLinking.search')}
          value={q}
          onChange={(e) => {
            setQ(e.currentTarget.value);
            setOffset(0);
          }}
          w={{ base: '100%', sm: 280 }}
        />
        <Chip.Group
          value={band}
          onChange={(v) => {
            setBand(String(v));
            setOffset(0);
          }}
        >
          <Group gap={6}>
            {['', 'high', 'medium', 'low', 'none'].map((b) => (
              <Chip key={b || 'all'} value={b} size="xs" variant="outline">
                {b ? t(`webSaleLinking.band.${b}` as 'webSaleLinking.band.high') : t('webSaleLinking.band.all')}
              </Chip>
            ))}
          </Group>
        </Chip.Group>
      </Group>

      {listQ.isLoading ? (
        <Group justify="center" p="lg">
          <Loader size="sm" />
        </Group>
      ) : listQ.isError ? (
        <Alert color="red" variant="light" title={t('webSaleLinking.error.load')}>
          <Stack gap="xs" align="flex-start">
            <Text size="sm">{readableApiErrorMessage(listQ.error)}</Text>
            <Button size="xs" variant="default" onClick={() => listQ.refetch()}>
              {t('webSalesLedger.page.retry')}
            </Button>
          </Stack>
        </Alert>
      ) : rows.length === 0 ? (
        <div className={classes.panel}>
          <Stack p="lg" gap={4}>
            <Text size="sm" fw={500}>
              {q || band ? t('webSaleLinking.empty.filtered') : t('webSaleLinking.empty.title')}
            </Text>
            {!q && !band && (
              <Text size="xs" c="dimmed">
                {t('webSaleLinking.empty.hint')}
              </Text>
            )}
          </Stack>
        </div>
      ) : (
        <Stack gap="sm">
          {rows.map((s) => {
            const p = s.proposal;
            return (
              <div key={s.id} className={classes.panel} style={{ padding: 12 }}>
                <Stack gap="xs">
                  <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs">
                    <Stack gap={2} style={{ minWidth: 0 }}>
                      <Group gap={6} wrap="nowrap">
                        <Text size="sm" fw={600} truncate>
                          {customerOf(s)}
                        </Text>
                        {p && <BandBadge band={p.band} />}
                        {p?.groupAsk && (
                          <Text size="xs" c="dimmed">
                            {t('webSaleLinking.askedInGroup')}
                          </Text>
                        )}
                      </Group>
                      <Text size="xs" c="dimmed" truncate>
                        {[s.customerPhone, s.city, itemsSummary(t, s.items)].filter(Boolean).join(' · ') || t('webSalesLedger.items.none')}
                      </Text>
                      <Text size="xs" c="dimmed">
                        {saleDay(s.saleDate, locale)}
                        {s.salespersonDisplayName ? ` · ${s.salespersonDisplayName}` : ''}
                      </Text>
                    </Stack>
                    <Text size="sm" fw={600} className={classes.num} style={{ whiteSpace: 'nowrap' }}>
                      {s.value !== null ? saleMoney(s.value, s.currency) : '—'}
                    </Text>
                  </Group>

                  {p ? (
                    <SaleCandidates
                      candidates={p.candidates}
                      busyLeadId={busy?.startsWith(`${s.id}:`) ? busy.slice(s.id.length + 1) : null}
                      onLink={(leadId) => link.mutate({ saleId: s.id, leadId })}
                    />
                  ) : (
                    <Text size="xs" c="dimmed">
                      {t('webSaleLinking.candidates.notChecked')}
                    </Text>
                  )}

                  <Group gap="xs" wrap="wrap">
                    <Button size="compact-xs" variant="default" loading={busy === `${s.id}:match`} onClick={() => rematch.mutate({ saleId: s.id, useAi: false })}>
                      {t('webSaleLinking.action.find')}
                    </Button>
                    {p && p.candidates.length > 1 && (
                      <Button size="compact-xs" variant="subtle" onClick={() => rematch.mutate({ saleId: s.id, useAi: true })}>
                        {t('webSaleLinking.action.askAi')}
                      </Button>
                    )}
                    <Button size="compact-xs" variant="default" onClick={() => setOther({ sale: s, leadId: null })}>
                      {t('webSaleLinking.action.other')}
                    </Button>
                    <Button
                      size="compact-xs"
                      variant="default"
                      onClick={() => setCreate({ sale: s, name: s.customerName ?? '', phone: s.customerPhone ?? '', city: s.city ?? '' })}
                    >
                      {t('webSaleLinking.action.create')}
                    </Button>
                    <Button size="compact-xs" variant="subtle" color="gray" onClick={() => setNotSale({ sale: s, reason: '' })}>
                      {t('webSaleLinking.action.notSale')}
                    </Button>
                  </Group>
                </Stack>
              </div>
            );
          })}
          {total > PAGE && (
            <Group justify="space-between">
              <Text size="xs" c="dimmed">
                {t('webSalesLedger.page.showing', { from: offset + 1, to: Math.min(offset + PAGE, total), total })}
              </Text>
              <Group gap="xs">
                <Button size="xs" variant="default" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>
                  {t('webSalesLedger.page.prev')}
                </Button>
                <Button size="xs" variant="default" disabled={offset + PAGE >= total} onClick={() => setOffset(offset + PAGE)}>
                  {t('webSalesLedger.page.next')}
                </Button>
              </Group>
            </Group>
          )}
        </Stack>
      )}

      <Modal opened={!!other} onClose={() => setOther(null)} title={t('webSaleLinking.other.title')} centered>
        {other && (
          <Stack gap="sm">
            <Text size="sm">{customerOf(other.sale)}</Text>
            <SaleLeadSelect value={other.leadId} onChange={(id) => setOther({ ...other, leadId: id })} required />
            <Group justify="flex-end">
              <Button
                disabled={!other.leadId}
                loading={link.isPending}
                onClick={() => other.leadId && link.mutate({ saleId: other.sale.id, leadId: other.leadId })}
              >
                {t('webSaleLinking.action.link')}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>

      <Modal opened={!!create} onClose={() => setCreate(null)} title={t('webSaleLinking.create.title')} centered>
        {create && (
          <Stack gap="sm">
            <Text size="xs" c="dimmed">
              {t('webSaleLinking.create.hint')}
            </Text>
            <TextInput label={t('webSaleLinking.create.name')} value={create.name} onChange={(e) => setCreate({ ...create, name: e.currentTarget.value })} required />
            <TextInput label={t('webSaleLinking.create.phone')} value={create.phone} onChange={(e) => setCreate({ ...create, phone: e.currentTarget.value })} />
            <TextInput label={t('webSaleLinking.create.city')} value={create.city} onChange={(e) => setCreate({ ...create, city: e.currentTarget.value })} />
            <Group justify="flex-end">
              <Button
                disabled={!create.name.trim()}
                loading={makeLead.isPending}
                onClick={() => makeLead.mutate({ saleId: create.sale.id, name: create.name, phone: create.phone, city: create.city })}
              >
                {t('webSaleLinking.create.save')}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>

      <Modal opened={!!notSale} onClose={() => setNotSale(null)} title={t('webSaleLinking.notSale.title')} centered>
        {notSale && (
          <Stack gap="sm">
            <Text size="sm">{t('webSaleLinking.notSale.hint', { customer: customerOf(notSale.sale) })}</Text>
            <TextInput
              label={t('webSaleLinking.notSale.reason')}
              placeholder={t('webSaleLinking.notSale.reasonPh')}
              value={notSale.reason}
              onChange={(e) => setNotSale({ ...notSale, reason: e.currentTarget.value })}
            />
            <Group justify="flex-end">
              <Button color="red" variant="light" loading={dismiss.isPending} onClick={() => dismiss.mutate({ saleId: notSale.sale.id, reason: notSale.reason })}>
                {t('webSaleLinking.notSale.confirm')}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
    </Stack>
  );
}
