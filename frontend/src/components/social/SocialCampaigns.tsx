'use client';

import React, { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Card,
  CopyButton,
  Group,
  Modal,
  NumberInput,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Table,
  Text,
  Textarea,
  TextInput,
  Tooltip,
} from '@mantine/core';
import { DateInput } from '@mantine/dates';
import { notifications } from '@mantine/notifications';
import { IconArchive, IconCheck, IconCopy, IconDownload, IconInfoCircle, IconPencil, IconPlus, IconPrinter, IconQrcode } from '@tabler/icons-react';
import { QRCodeCanvas, QRCodeSVG } from 'qrcode.react';
import dayjs from 'dayjs';
import { useT, type AppKey } from '@/i18n/app';
import { SocialService, type CampaignInput, type CampaignKind, type MarketingCampaign } from '@/services/social.service';

type T = ReturnType<typeof useT>['t'];

const KINDS: CampaignKind[] = ['newspaper', 'hoarding', 'exhibition', 'vehicle', 'visiting_card', 'flyer', 'product_tag', 'shop_board', 'radio_tv', 'other'];
const kindKey = (k: CampaignKind) => `webCampaign.kind_${k}` as AppKey;

const inr = (n: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(n);
const num = (n: number) => new Intl.NumberFormat('en-IN').format(n);

/**
 * G8.1: offline marketing (newspaper ads, hoardings, exhibitions, vehicle stickers, visiting
 * cards…) with a tracked QR code each, and what each rupee brought back.
 */
export function SocialCampaigns() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [showArchived, setShowArchived] = useState(false);
  const [editing, setEditing] = useState<MarketingCampaign | 'new' | null>(null);
  const [qrFor, setQrFor] = useState<MarketingCampaign | null>(null);
  const key = ['social-campaigns', showArchived];
  const { data } = useQuery({ queryKey: key, queryFn: () => SocialService.campaigns.list(showArchived) });
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['social-campaigns'] });
  const archive = useMutation({
    mutationFn: (c: MarketingCampaign) => SocialService.campaigns.update(c.id, { archived: !c.archived }),
    onSuccess: refresh,
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });

  const totals = data?.totals;
  const campaigns = data?.campaigns ?? [];
  return (
    <Stack gap="md">
      <Group justify="space-between" align="flex-start" wrap="wrap">
        <div style={{ maxWidth: 720 }}>
          <Text fw={600}>{t('webCampaign.title')}</Text>
          <Text size="sm" c="dimmed">
            {t('webCampaign.subtitle')}
          </Text>
        </div>
        <Button leftSection={<IconPlus size={16} />} onClick={() => setEditing('new')}>
          {t('webCampaign.new')}
        </Button>
      </Group>

      {totals && campaigns.length > 0 && (
        <SimpleGrid cols={{ base: 2, sm: 3, lg: 6 }} spacing="sm">
          <Stat label={t('webCampaign.spent')} value={inr(totals.costInr)} />
          <Stat label={t('webCampaign.scans')} value={num(totals.scans)} />
          <Stat label={t('webCampaign.enquiries')} value={num(totals.enquiries)} strong />
          <Stat label={t('webCampaign.sales')} value={num(totals.won)} />
          <Stat label={t('webCampaign.revenue')} value={inr(totals.revenue)} strong />
          <Stat
            label={t('webCampaign.returnPerRupee')}
            value={totals.returnPerRupee === null ? '—' : `₹${totals.returnPerRupee}`}
          />
        </SimpleGrid>
      )}

      {campaigns.length === 0 ? (
        <Card withBorder radius="md" p="md">
          <Group gap="sm" align="flex-start" wrap="nowrap">
            <IconQrcode size={28} />
            <div>
              <Text size="sm" fw={600}>
                {showArchived ? t('webCampaign.noneArchived') : t('webCampaign.empty')}
              </Text>
              <Text size="sm" c="dimmed">
                {t('webCampaign.emptyHelp')}
              </Text>
            </div>
          </Group>
        </Card>
      ) : (
        <Card withBorder radius="md" p="sm">
          <Table.ScrollContainer minWidth={860}>
            <Table verticalSpacing={6} fz="sm" highlightOnHover>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('webCampaign.colCampaign')}</Table.Th>
                  <Table.Th ta="right">{t('webCampaign.cost')}</Table.Th>
                  <Table.Th ta="right">{t('webCampaign.scans')}</Table.Th>
                  <Table.Th ta="right">{t('webCampaign.enquiries')}</Table.Th>
                  <Table.Th ta="right">{t('webCampaign.sales')}</Table.Th>
                  <Table.Th ta="right">{t('webCampaign.revenue')}</Table.Th>
                  <Table.Th ta="right">{t('webCampaign.perEnquiry')}</Table.Th>
                  <Table.Th ta="right">{t('webCampaign.returnPerRupee')}</Table.Th>
                  <Table.Th />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {campaigns.map((c) => (
                  <Table.Tr key={c.id}>
                    <Table.Td>
                      <Text size="sm" fw={600}>
                        {c.name}
                      </Text>
                      <Group gap={6}>
                        <Badge size="xs" variant="light" color="neutral">
                          {t(kindKey(c.kind))}
                        </Badge>
                        {(c.startsOn || c.endsOn) && (
                          <Text size="xs" c="dimmed">
                            {c.startsOn ? dayjs(c.startsOn).format('D MMM') : '…'} – {c.endsOn ? dayjs(c.endsOn).format('D MMM YYYY') : t('webCampaign.ongoing')}
                          </Text>
                        )}
                        {c.archived && (
                          <Badge size="xs" variant="outline" color="neutral">
                            {t('webCampaign.archived')}
                          </Badge>
                        )}
                      </Group>
                    </Table.Td>
                    <Table.Td ta="right">{c.costInr ? inr(c.costInr) : '—'}</Table.Td>
                    <Table.Td ta="right">{num(c.scans)}</Table.Td>
                    <Table.Td ta="right" fw={600}>
                      {num(c.enquiries)}
                    </Table.Td>
                    <Table.Td ta="right">{num(c.won)}</Table.Td>
                    <Table.Td ta="right">{c.revenue ? inr(c.revenue) : '—'}</Table.Td>
                    <Table.Td ta="right">{c.costPerEnquiry === null ? '—' : inr(c.costPerEnquiry)}</Table.Td>
                    <Table.Td ta="right">{c.returnPerRupee === null ? '—' : `₹${c.returnPerRupee}`}</Table.Td>
                    <Table.Td>
                      <Group gap={2} wrap="nowrap" justify="flex-end">
                        <Tooltip label={t('webCampaign.qr')}>
                          <ActionIcon variant="subtle" aria-label={`${t('webCampaign.qr')}: ${c.name}`} onClick={() => setQrFor(c)} disabled={!c.url}>
                            <IconQrcode size={16} />
                          </ActionIcon>
                        </Tooltip>
                        <Tooltip label={t('webCampaign.edit')}>
                          <ActionIcon variant="subtle" aria-label={`${t('webCampaign.edit')}: ${c.name}`} onClick={() => setEditing(c)}>
                            <IconPencil size={16} />
                          </ActionIcon>
                        </Tooltip>
                        <Tooltip label={c.archived ? t('webCampaign.unarchive') : t('webCampaign.archive')}>
                          <ActionIcon
                            variant="subtle"
                            aria-label={`${c.archived ? t('webCampaign.unarchive') : t('webCampaign.archive')}: ${c.name}`}
                            onClick={() => archive.mutate(c)}
                          >
                            <IconArchive size={16} />
                          </ActionIcon>
                        </Tooltip>
                      </Group>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        </Card>
      )}

      <Group justify="space-between" wrap="wrap">
        <Switch size="xs" label={t('webCampaign.showArchived')} checked={showArchived} onChange={(e) => setShowArchived(e.currentTarget.checked)} />
        <Group gap={6}>
          <IconInfoCircle size={14} />
          <Text size="xs" c="dimmed">
            {t('webCampaign.howCounted')}
          </Text>
        </Group>
      </Group>

      {editing && (
        <CampaignForm
          campaign={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(c, created) => {
            setEditing(null);
            refresh();
            if (created) setQrFor(c);
          }}
        />
      )}
      {qrFor && <QrModal campaign={qrFor} businessName={data?.businessName ?? null} onClose={() => setQrFor(null)} />}
    </Stack>
  );
}

function Stat({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <Card withBorder radius="md" p="sm">
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Text fw={strong ? 700 : 600} size="lg">
        {value}
      </Text>
    </Card>
  );
}

function CampaignForm({
  campaign,
  onClose,
  onSaved,
}: {
  campaign: MarketingCampaign | null;
  onClose: () => void;
  onSaved: (c: MarketingCampaign, created: boolean) => void;
}) {
  const { t } = useT();
  const [form, setForm] = useState<CampaignInput>({
    name: campaign?.name ?? '',
    kind: campaign?.kind ?? 'newspaper',
    costInr: campaign?.costInr ?? 0,
    startsOn: campaign?.startsOn ?? dayjs().format('YYYY-MM-DD'),
    endsOn: campaign?.endsOn ?? null,
    notes: campaign?.notes ?? '',
  });
  const save = useMutation({
    mutationFn: () => (campaign ? SocialService.campaigns.update(campaign.id, form) : SocialService.campaigns.create(form)),
    onSuccess: (c) => onSaved(c, !campaign),
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });
  const day = (v: string | null) => (v ? dayjs(v).toDate() : null);
  return (
    <Modal opened onClose={onClose} title={campaign ? t('webCampaign.edit') : t('webCampaign.new')} size="md">
      <Stack gap="sm">
        <TextInput
          label={t('webCampaign.name')}
          placeholder={t('webCampaign.namePlaceholder')}
          maxLength={120}
          value={form.name}
          onChange={(e) => {
            const value = e.currentTarget.value;
            setForm((f) => ({ ...f, name: value }));
          }}
          data-autofocus
        />
        <Select
          label={t('webCampaign.kind')}
          data={KINDS.map((k) => ({ value: k, label: t(kindKey(k)) }))}
          value={form.kind}
          onChange={(v) => v && setForm((f) => ({ ...f, kind: v as CampaignKind }))}
          allowDeselect={false}
          disabled={Boolean(campaign)}
          description={campaign ? t('webCampaign.kindFixed') : undefined}
        />
        <NumberInput
          label={t('webCampaign.costLabel')}
          description={t('webCampaign.costHelp')}
          prefix="₹"
          thousandSeparator=","
          min={0}
          max={1_000_000_000}
          allowDecimal={false}
          value={form.costInr ?? 0}
          onChange={(v) => setForm((f) => ({ ...f, costInr: Number(v) || 0 }))}
        />
        <Group grow>
          <DateInput
            label={t('webCampaign.startsOn')}
            value={day(form.startsOn ?? null)}
            onChange={(v) => setForm((f) => ({ ...f, startsOn: v ? dayjs(v).format('YYYY-MM-DD') : null }))}
            valueFormat="D MMM YYYY"
            clearable
          />
          <DateInput
            label={t('webCampaign.endsOn')}
            value={day(form.endsOn ?? null)}
            onChange={(v) => setForm((f) => ({ ...f, endsOn: v ? dayjs(v).format('YYYY-MM-DD') : null }))}
            valueFormat="D MMM YYYY"
            clearable
          />
        </Group>
        <Textarea
          label={t('webCampaign.notes')}
          autosize
          minRows={2}
          maxLength={1000}
          value={form.notes ?? ''}
          onChange={(e) => {
            const value = e.currentTarget.value;
            setForm((f) => ({ ...f, notes: value }));
          }}
        />
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            {t('app.cancel')}
          </Button>
          <Button loading={save.isPending} disabled={!form.name?.trim()} onClick={() => save.mutate()}>
            {campaign ? t('webCampaign.save') : t('webCampaign.create')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Opens a print-ready page: one poster, or a sheet of small stickers for tags and cards. */
function printSheet(t: T, svg: string, campaign: MarketingCampaign, businessName: string | null, layout: 'poster' | 'stickers') {
  const title = esc(businessName || campaign.name);
  const scan = esc(t('webCampaign.scanToChat'));
  const body =
    layout === 'poster'
      ? `<div class="poster"><h1>${title}</h1><div class="qr">${svg}</div><p class="scan">${scan}</p><p class="code">${esc(campaign.code ?? '')}</p></div>`
      : `<div class="grid">${Array.from({ length: 12 }, () => `<div class="sticker"><div class="qr">${svg}</div><p>${scan}</p></div>`).join('')}</div>`;
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(campaign.name)}</title><style>
@page{size:A4;margin:12mm}body{margin:0;font-family:system-ui,sans-serif;text-align:center}
.poster{padding-top:30mm}.poster h1{font-size:30pt;margin:0 0 12mm}.poster .qr svg{width:120mm;height:120mm}
.scan{font-size:22pt;font-weight:700;margin:10mm 0 2mm}.code{font-size:10pt;letter-spacing:2px}
.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:6mm}.sticker{border:1px dashed;padding:4mm;break-inside:avoid}
.sticker .qr svg{width:44mm;height:44mm}.sticker p{margin:2mm 0 0;font-size:9pt;font-weight:600}
</style></head><body>${body}<script>window.onload=function(){window.print()}</script></body></html>`;
  const win = window.open('', '_blank');
  if (!win) return false;
  win.document.write(html);
  win.document.close();
  return true;
}

function QrModal({ campaign, businessName, onClose }: { campaign: MarketingCampaign; businessName: string | null; onClose: () => void }) {
  const { t } = useT();
  const svgBox = useRef<HTMLDivElement>(null);
  const canvasBox = useRef<HTMLDivElement>(null);
  const url = campaign.url ?? '';
  const svg = () => svgBox.current?.querySelector('svg')?.outerHTML ?? '';
  const print = (layout: 'poster' | 'stickers') => {
    if (!printSheet(t, svg(), campaign, businessName, layout)) {
      notifications.show({ color: 'red', message: t('webCampaign.popupBlocked') });
    }
  };
  const downloadPng = () => {
    const canvas = canvasBox.current?.querySelector('canvas');
    if (!canvas) return;
    const a = document.createElement('a');
    a.href = canvas.toDataURL('image/png');
    a.download = `qr-${campaign.name.replace(/[^\w-]+/g, '-').slice(0, 40)}.png`;
    a.click();
  };
  return (
    <Modal opened onClose={onClose} title={`${t('webCampaign.qr')}: ${campaign.name}`} size="md">
      <Stack gap="sm" align="center">
        <div ref={svgBox}>
          <QRCodeSVG value={url} size={220} marginSize={2} level="M" title={campaign.name} />
        </div>
        {/* A large copy for the PNG download (print shops want at least 1000 px). */}
        <div ref={canvasBox} style={{ display: 'none' }}>
          <QRCodeCanvas value={url} size={1200} marginSize={4} level="M" />
        </div>
        <Group gap={4} wrap="nowrap">
          <Text size="sm" style={{ wordBreak: 'break-all' }}>
            {url}
          </Text>
          <CopyButton value={url}>
            {({ copied, copy }) => (
              <Tooltip label={copied ? t('app.copied') : t('app.copy')}>
                <ActionIcon variant="subtle" onClick={copy} aria-label={t('app.copy')}>
                  {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
                </ActionIcon>
              </Tooltip>
            )}
          </CopyButton>
        </Group>
        <Group gap="xs" justify="center">
          <Button size="xs" variant="default" leftSection={<IconDownload size={14} />} onClick={downloadPng}>
            {t('webCampaign.downloadPng')}
          </Button>
          <Button size="xs" variant="default" leftSection={<IconPrinter size={14} />} onClick={() => print('poster')}>
            {t('webCampaign.printPoster')}
          </Button>
          <Button size="xs" variant="default" leftSection={<IconPrinter size={14} />} onClick={() => print('stickers')}>
            {t('webCampaign.printStickers')}
          </Button>
        </Group>
        <Alert color="info" variant="light" p="xs" icon={<IconInfoCircle size={16} />}>
          <Text size="xs">{t('webCampaign.qrHelp')}</Text>
        </Alert>
      </Stack>
    </Modal>
  );
}
