'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Card,
  CopyButton,
  Group,
  MultiSelect,
  NumberInput,
  PasswordInput,
  SegmentedControl,
  Select,
  SimpleGrid,
  Skeleton,
  Stack,
  Switch,
  Table,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconArrowsExchange, IconCheck, IconCopy, IconPlus, IconTrash } from '@tabler/icons-react';
import api from '@/utils/api';
import { useAuthStore } from '@/store/auth.store';
import { useT, type AppKey } from '@/i18n/app';
import { GuideVideoSlot } from '@/components/guide-videos/GuideVideoSlot';
import {
  DEFAULT_TRADING_SETTINGS,
  TRADE_AUTONOMIES,
  TRADE_STEPS,
  TRADING_KEYS,
  TradingService,
  isRouteMissing,
  razorpayWebhookUrl,
  type TradeAutonomy,
  type TradeMarginPolicy,
  type TradingSettings,
} from '@/services/trading.service';
import { NotLive, errText, tradeCard } from '@/components/trading/trading-format';
import { TradingOpsSettingsSection } from '@/components/trading/OpsSettings';

type WaInstance = { id: string; name: string; provider: string; phoneNumber?: string | null };
type Member = { id: string; name: string; role?: string };
type DtTemplate = { name: string; language: string; status: string };

const OFFICIAL = ['doubletick', 'meta_cloud'];

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <Card padding="lg" radius="md" style={tradeCard}>
      <Stack gap="sm">
        <div>
          <Text fw={700}>{title}</Text>
          {hint ? (
            <Text size="xs" c="dimmed">
              {hint}
            </Text>
          ) : null}
        </div>
        {children}
      </Stack>
    </Card>
  );
}

/** Settings → Trading: every TradingSettings field (owner / admin change it; the desk is off by default). */
export default function TradingSettingsPage() {
  const { t } = useT();
  const qc = useQueryClient();
  const profile = useAuthStore((s) => s.userProfile);
  const orgId = profile?.organizationId ?? '';
  const canEdit = !!profile?.isSuperAdmin || ['owner', 'admin'].includes(profile?.role ?? '');
  const ro = !canEdit;

  const settings = useQuery({ queryKey: TRADING_KEYS.settings, queryFn: TradingService.settings, retry: false });
  const [s, setS] = useState<TradingSettings | null>(null);
  useEffect(() => {
    if (settings.data) setS(structuredClone(settings.data));
  }, [settings.data]);

  const instancesQ = useQuery({
    queryKey: ['whatsapp-instances', orgId],
    queryFn: () => api.get<WaInstance[]>(`/organizations/${orgId}/whatsapp-instances`),
    enabled: !!orgId,
  });
  const membersQ = useQuery({ queryKey: ['organization-members', orgId], queryFn: () => api.get<Member[]>('/organizations/members'), enabled: !!orgId });
  const templatesQ = useQuery({
    queryKey: ['trading', 'dt-templates', s?.rfq.templateInstanceId],
    queryFn: () =>
      api
        .get<{ templates: DtTemplate[] }>(`/organizations/${orgId}/whatsapp-instances/${s!.rfq.templateInstanceId}/doubletick-templates`)
        .then((r) => r?.templates ?? []),
    enabled: !!orgId && !!s?.rfq.templateInstanceId,
    retry: false,
  });

  const instances = instancesQ.data ?? [];
  const warmOptions = instances.map((i) => ({ value: i.id, label: `${i.name}${i.phoneNumber ? ` · ${i.phoneNumber}` : ''}` }));
  const officialOptions = instances.filter((i) => OFFICIAL.includes(i.provider)).map((i) => ({ value: i.id, label: `${i.name}${i.phoneNumber ? ` · ${i.phoneNumber}` : ''}` }));
  const memberOptions = useMemo(() => (membersQ.data ?? []).map((m) => ({ value: m.id, label: m.name || m.id })), [membersQ.data]);
  const templateOptions = (templatesQ.data ?? []).filter((x) => !x.status || /approved/i.test(x.status)).map((x) => ({ value: x.name, label: `${x.name} (${x.language})` }));

  const save = useMutation({
    mutationFn: () => {
      // The Razorpay block has its own save (secrets never go through PATCH settings).
      const { razorpay: _razorpay, ...rest } = s!;
      return TradingService.updateSettings(rest);
    },
    onSuccess: (res) => {
      qc.setQueryData(TRADING_KEYS.settings, res);
      notifications.show({ color: 'green', message: t('app.saved') });
    },
    onError: (err) => notifications.show({ color: 'red', message: errText(err, t) }),
  });

  const [rzp, setRzp] = useState({ keyId: '', keySecret: '', webhookSecret: '' });
  useEffect(() => {
    if (settings.data?.razorpay.keyId) setRzp((r) => ({ ...r, keyId: r.keyId || settings.data!.razorpay.keyId || '' }));
  }, [settings.data]);
  const saveKeys = useMutation({
    mutationFn: () =>
      TradingService.razorpayKeys({
        keyId: rzp.keyId.trim(),
        keySecret: rzp.keySecret.trim() || undefined,
        webhookSecret: rzp.webhookSecret.trim() || undefined,
      }),
    onSuccess: () => {
      setRzp((r) => ({ ...r, keySecret: '', webhookSecret: '' }));
      notifications.show({ color: 'green', message: t('webTrading.set.rzpSaved') });
      void qc.invalidateQueries({ queryKey: TRADING_KEYS.settings });
    },
    onError: (err) => notifications.show({ color: 'red', message: errText(err, t) }),
  });

  if (settings.isLoading) return <Skeleton h={400} radius="md" />;
  if (settings.isError && !isRouteMissing(settings.error))
    return (
      <Alert color="red" variant="light" title={t('app.loadFailed')}>
        {errText(settings.error, t)}
      </Alert>
    );
  const cur = s ?? DEFAULT_TRADING_SETTINGS;
  const set = (patch: Partial<TradingSettings>) => setS({ ...cur, ...patch });
  const setRfq = (patch: Partial<TradingSettings['rfq']>) => set({ rfq: { ...cur.rfq, ...patch } });
  const setNego = (patch: Partial<TradingSettings['negotiation']>) => set({ negotiation: { ...cur.negotiation, ...patch } });
  const setSla = (patch: Partial<TradingSettings['sla']>) => set({ sla: { ...cur.sla, ...patch } });
  const setRelay = (patch: Partial<TradingSettings['relay']>) => set({ relay: { ...cur.relay, ...patch } });
  const setMargin = (i: number, patch: Partial<TradeMarginPolicy>) => set({ margins: cur.margins.map((m, j) => (j === i ? { ...m, ...patch } : m)) });
  const n = (v: string | number) => (typeof v === 'number' ? v : Number(v) || 0);
  const num = (label: string, value: number, onChange: (v: number) => void, extra: { min?: number; max?: number; suffix?: string; hint?: string } = {}) => (
    <NumberInput
      label={label}
      description={extra.hint}
      value={value}
      onChange={(v) => onChange(n(v))}
      min={extra.min ?? 0}
      max={extra.max}
      suffix={extra.suffix ? (extra.suffix === '%' ? '%' : ` ${extra.suffix}`) : undefined}
      disabled={ro}
      allowNegative={false}
    />
  );
  const autonomyData = TRADE_AUTONOMIES.map((a) => ({ value: a, label: t(`webTrading.autonomy.${a}`) }));
  const min = t('webTrading.set.unitMin');
  const webhook = orgId ? razorpayWebhookUrl(orgId) : '';
  const notLive = settings.isError;

  return (
    <Stack gap="md" pb={80}>
      <Group justify="space-between" wrap="wrap">
        <div>
          <Title order={3} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <IconArrowsExchange size={24} /> {t('webTrading.set.title')}
          </Title>
          <Text size="sm" c="dimmed">
            {t('webTrading.set.intro')}
          </Text>
        </div>
        <GuideVideoSlot featureKey="trading-settings" size="sm" />
      </Group>
      {notLive ? <NotLive t={t} /> : null}
      {ro ? (
        <Alert color="gray" variant="light">
          {t('webTrading.set.readOnly')}
        </Alert>
      ) : null}

      <Section title={t('webTrading.set.desk')} hint={t('webTrading.set.deskHint')}>
        <Switch label={t('webTrading.set.enabled')} checked={cur.enabled} onChange={(e) => set({ enabled: e.currentTarget.checked })} disabled={ro} />
        <div>
          <Text size="sm" fw={500} mb={4}>
            {t('webTrading.set.autonomy')}
          </Text>
          <SegmentedControl value={cur.autonomy} onChange={(v) => set({ autonomy: v as TradeAutonomy })} data={autonomyData} disabled={ro} />
          <Text size="xs" c="dimmed" mt={4}>
            {t(`webTrading.autonomyHint.${cur.autonomy}`)}
          </Text>
        </div>
        <Text size="sm" fw={500}>
          {t('webTrading.set.perStep')}
        </Text>
        <SimpleGrid cols={{ base: 1, sm: 2, md: 3 }} spacing="sm">
          {TRADE_STEPS.map((step) => (
            <Select
              key={step}
              label={t(`webTrading.step.${step}` as AppKey)}
              data={[{ value: '', label: t('webTrading.set.sameAsDesk') }, ...autonomyData]}
              value={cur.stepAutonomy[step] ?? ''}
              onChange={(v) => {
                const next = { ...cur.stepAutonomy };
                if (v) next[step] = v as TradeAutonomy;
                else delete next[step];
                set({ stepAutonomy: next });
              }}
              allowDeselect={false}
              disabled={ro}
            />
          ))}
        </SimpleGrid>
      </Section>

      <Section title={t('webTrading.set.rfq')} hint={t('webTrading.set.rfqHint')}>
        <SegmentedControl
          value={cur.rfq.sendMode}
          onChange={(v) => setRfq({ sendMode: v as TradingSettings['rfq']['sendMode'] })}
          data={[
            { value: 'manual', label: t('webTrading.set.rfqManual') },
            { value: 'auto_top_n', label: t('webTrading.set.rfqAuto') },
          ]}
          disabled={ro}
        />
        <SimpleGrid cols={{ base: 1, sm: 2, md: 3 }} spacing="sm">
          {num(t('webTrading.set.topN'), cur.rfq.topN, (v) => setRfq({ topN: v }), { min: 1, max: 50 })}
          {num(t('webTrading.set.maxWaves'), cur.rfq.maxWaves, (v) => setRfq({ maxWaves: v }), { min: 1, max: 10 })}
          {num(t('webTrading.set.waitQuotes'), cur.rfq.waitQuotes, (v) => setRfq({ waitQuotes: v }), { min: 1 })}
          {num(t('webTrading.set.waitMinutes'), cur.rfq.waitMinutes, (v) => setRfq({ waitMinutes: v }), { suffix: min })}
          {num(t('webTrading.set.reminderMinutes'), cur.rfq.reminderMinutes, (v) => setRfq({ reminderMinutes: v }), { suffix: min })}
          {num(t('webTrading.set.noReplyMinutes'), cur.rfq.noReplyMinutes, (v) => setRfq({ noReplyMinutes: v }), { suffix: min })}
          {num(t('webTrading.set.gapMin'), cur.rfq.gapSecondsMin, (v) => setRfq({ gapSecondsMin: v }), { suffix: t('webTrading.set.unitSec') })}
          {num(t('webTrading.set.gapMax'), cur.rfq.gapSecondsMax, (v) => setRfq({ gapSecondsMax: v }), { suffix: t('webTrading.set.unitSec') })}
          {num(t('webTrading.set.maxPerVendor'), cur.rfq.maxPerVendorPerDay, (v) => setRfq({ maxPerVendorPerDay: v }), { min: 1 })}
          {num(t('webTrading.set.warmDays'), cur.rfq.warmDays, (v) => setRfq({ warmDays: v }), { min: 1, hint: t('webTrading.set.warmDaysHint') })}
        </SimpleGrid>
        <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
          <Select
            label={t('webTrading.set.warmInstance')}
            description={t('webTrading.set.warmInstanceHint')}
            placeholder={t('webTrading.set.orgSalesNumber')}
            data={warmOptions}
            value={cur.rfq.warmInstanceId}
            onChange={(v) => setRfq({ warmInstanceId: v })}
            clearable
            disabled={ro}
          />
          <Select
            label={t('webTrading.set.templateInstance')}
            description={t('webTrading.set.templateInstanceHint')}
            placeholder={officialOptions.length ? undefined : t('webTrading.set.noOfficial')}
            data={officialOptions}
            value={cur.rfq.templateInstanceId}
            onChange={(v) => setRfq({ templateInstanceId: v, templateName: null })}
            clearable
            disabled={ro}
          />
          {templateOptions.length ? (
            <Select
              label={t('webTrading.set.templateName')}
              description={t('webTrading.set.templateNameHint')}
              data={templateOptions}
              value={cur.rfq.templateName}
              onChange={(v) => setRfq({ templateName: v })}
              searchable
              clearable
              disabled={ro}
            />
          ) : (
            <TextInput
              label={t('webTrading.set.templateName')}
              description={t('webTrading.set.templateNameHint')}
              value={cur.rfq.templateName ?? ''}
              onChange={(e) => setRfq({ templateName: e.currentTarget.value || null })}
              disabled={ro || !cur.rfq.templateInstanceId}
            />
          )}
        </SimpleGrid>
        <Text size="xs" c="dimmed">
          {t('webTrading.set.coldRule')}
        </Text>
        {num(t('webTrading.set.holdMessage'), cur.customerHoldMessageMinutes, (v) => set({ customerHoldMessageMinutes: v }), { suffix: min, hint: t('webTrading.set.holdMessageHint') })}
      </Section>

      <Section title={t('webTrading.set.margins')} hint={t('webTrading.set.marginsHint')}>
        <Table.ScrollContainer minWidth={640}>
          <Table verticalSpacing="xs">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('webTrading.set.category')}</Table.Th>
                <Table.Th>{t('webTrading.set.minPerUnit')}</Table.Th>
                <Table.Th>{t('webTrading.set.targetPerUnit')}</Table.Th>
                <Table.Th>{t('webTrading.set.minPct')}</Table.Th>
                <Table.Th>{t('webTrading.set.targetPct')}</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {cur.margins.map((m, i) => (
                <Table.Tr key={i}>
                  <Table.Td>
                    <TextInput size="xs" value={m.category} onChange={(e) => setMargin(i, { category: e.currentTarget.value })} disabled={ro || m.category === 'default'} />
                  </Table.Td>
                  {(['minMarginPerUnit', 'targetMarginPerUnit', 'minMarginPct', 'targetMarginPct'] as const).map((k) => (
                    <Table.Td key={k}>
                      <NumberInput size="xs" value={m[k]} onChange={(v) => setMargin(i, { [k]: n(v) } as Partial<TradeMarginPolicy>)} min={0} disabled={ro} allowNegative={false} />
                    </Table.Td>
                  ))}
                  <Table.Td>
                    {m.category !== 'default' && !ro ? (
                      <ActionIcon variant="subtle" color="red" aria-label={t('app.remove')} onClick={() => set({ margins: cur.margins.filter((_, j) => j !== i) })}>
                        <IconTrash size={16} />
                      </ActionIcon>
                    ) : null}
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
        {!ro ? (
          <Button
            size="xs"
            variant="light"
            w="fit-content"
            leftSection={<IconPlus size={14} />}
            onClick={() => set({ margins: [...cur.margins, { ...(cur.margins.find((m) => m.category === 'default') ?? DEFAULT_TRADING_SETTINGS.margins[0]), category: '' }] })}
          >
            {t('webTrading.set.addCategory')}
          </Button>
        ) : null}
        <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
          {num(t('webTrading.set.roundUp'), cur.roundUpTo, (v) => set({ roundUpTo: v }), { min: 1, hint: t('webTrading.set.roundUpHint') })}
          {num(t('webTrading.set.rateDeviation'), cur.rateIndexDeviationPct, (v) => set({ rateIndexDeviationPct: v }), { suffix: '%', hint: t('webTrading.set.rateDeviationHint') })}
        </SimpleGrid>
      </Section>

      <Section title={t('webTrading.set.negotiation')} hint={t('webTrading.set.negotiationHint')}>
        <SimpleGrid cols={{ base: 1, sm: 2, md: 3 }} spacing="sm">
          {num(t('webTrading.set.maxCustomerRounds'), cur.negotiation.maxCustomerRounds, (v) => setNego({ maxCustomerRounds: v }), { min: 1, max: 10 })}
          {num(t('webTrading.set.maxVendorRounds'), cur.negotiation.maxVendorRounds, (v) => setNego({ maxVendorRounds: v }), { min: 1, max: 10 })}
          {num(t('webTrading.set.maxDiscount'), cur.negotiation.maxDiscountPerRoundPct, (v) => setNego({ maxDiscountPerRoundPct: v }), { suffix: '%' })}
          {num(t('webTrading.set.buffer'), cur.negotiation.bufferPct, (v) => setNego({ bufferPct: v }), { suffix: '%', hint: t('webTrading.set.bufferHint') })}
          {num(t('webTrading.set.vendorReply'), cur.negotiation.vendorReplyMinutes, (v) => setNego({ vendorReplyMinutes: v }), { suffix: min })}
        </SimpleGrid>
      </Section>

      <Section title={t('webTrading.set.money')}>
        <SimpleGrid cols={{ base: 1, sm: 2, md: 3 }} spacing="sm">
          {num(t('webTrading.set.approvalLimit'), cur.approvalValueLimit, (v) => set({ approvalValueLimit: v }), { hint: t('webTrading.set.approvalLimitHint') })}
          {num(t('webTrading.set.validity'), cur.quoteValidityHours, (v) => set({ quoteValidityHours: v }), { min: 1, suffix: t('webTrading.set.unitHours') })}
          {num(t('webTrading.set.advance'), cur.advancePct, (v) => set({ advancePct: v }), { max: 100, suffix: '%' })}
          <Select
            label={t('webTrading.set.vendorTerms')}
            data={(['advance', 'after_qc', 'after_dispatch'] as const).map((v) => ({ value: v, label: t(`webTrading.terms.${v}`) }))}
            value={cur.vendorPaymentTerms}
            onChange={(v) => v && set({ vendorPaymentTerms: v as TradingSettings['vendorPaymentTerms'] })}
            allowDeselect={false}
            disabled={ro}
          />
          {num(t('webTrading.set.qcMin'), cur.qcPhotoMatchMin, (v) => set({ qcPhotoMatchMin: v }), { max: 100, suffix: '%', hint: t('webTrading.set.qcMinHint') })}
        </SimpleGrid>
      </Section>

      <Section title={t('webTrading.set.slas')} hint={t('webTrading.set.slasHint')}>
        <SimpleGrid cols={{ base: 1, sm: 2, md: 3 }} spacing="sm">
          {num(t('webTrading.set.slaRfq'), cur.sla.rfqReplyMinutes, (v) => setSla({ rfqReplyMinutes: v }), { suffix: min })}
          {num(t('webTrading.set.slaQuote'), cur.sla.customerQuoteMinutes, (v) => setSla({ customerQuoteMinutes: v }), { suffix: min })}
          {num(t('webTrading.set.slaRelay'), cur.sla.relayMinutes, (v) => setSla({ relayMinutes: v }), { suffix: min })}
          {num(t('webTrading.set.slaApproval'), cur.sla.approvalMinutes, (v) => setSla({ approvalMinutes: v }), { suffix: min })}
          {num(t('webTrading.set.slaQc'), cur.sla.qcHours, (v) => setSla({ qcHours: v }), { suffix: t('webTrading.set.unitHours') })}
          {num(t('webTrading.set.relayReminder'), cur.relay.reminderMinutes, (v) => setRelay({ reminderMinutes: v }), { suffix: min })}
          {num(t('webTrading.set.relayFallback'), cur.relay.fallbackMinutes, (v) => setRelay({ fallbackMinutes: v }), { suffix: min, hint: t('webTrading.set.relayFallbackHint') })}
          <TextInput type="time" label={t('webTrading.set.workStart')} value={cur.workingHours.start} onChange={(e) => set({ workingHours: { ...cur.workingHours, start: e.currentTarget.value } })} disabled={ro} />
          <TextInput type="time" label={t('webTrading.set.workEnd')} value={cur.workingHours.end} onChange={(e) => set({ workingHours: { ...cur.workingHours, end: e.currentTarget.value } })} disabled={ro} />
        </SimpleGrid>
      </Section>

      <Section title={t('webTrading.set.people')}>
        <MultiSelect
          label={t('webTrading.set.approvers')}
          description={t('webTrading.set.approversHint')}
          data={memberOptions}
          value={cur.approverUserIds}
          onChange={(v) => set({ approverUserIds: v })}
          searchable
          clearable
          disabled={ro}
        />
        <MultiSelect
          label={t('webTrading.set.traders')}
          description={t('webTrading.set.tradersHint')}
          data={memberOptions}
          value={cur.traderUserIds}
          onChange={(v) => set({ traderUserIds: v })}
          searchable
          clearable
          disabled={ro}
        />
      </Section>

      <TradingOpsSettingsSection readOnly={ro} />

      <Section title={t('webTrading.set.razorpay')} hint={t('webTrading.set.razorpayHint')}>
        <Group gap="xs">
          <Badge color={cur.razorpay.hasSecret ? 'green' : 'gray'} variant="light" tt="none">
            {cur.razorpay.hasSecret ? t('webTrading.set.secretSaved') : t('webTrading.set.secretMissing')}
          </Badge>
          <Badge color={cur.razorpay.hasWebhookSecret ? 'green' : 'gray'} variant="light" tt="none">
            {cur.razorpay.hasWebhookSecret ? t('webTrading.set.webhookSaved') : t('webTrading.set.webhookMissing')}
          </Badge>
        </Group>
        <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
          <TextInput label={t('webTrading.set.keyId')} placeholder="rzp_live_…" value={rzp.keyId} onChange={(e) => setRzp({ ...rzp, keyId: e.currentTarget.value })} disabled={ro} />
          <PasswordInput
            label={t('webTrading.set.keySecret')}
            placeholder={cur.razorpay.hasSecret ? t('webTrading.set.keepSaved') : undefined}
            value={rzp.keySecret}
            onChange={(e) => setRzp({ ...rzp, keySecret: e.currentTarget.value })}
            disabled={ro}
            autoComplete="new-password"
          />
          <PasswordInput
            label={t('webTrading.set.webhookSecret')}
            placeholder={cur.razorpay.hasWebhookSecret ? t('webTrading.set.keepSaved') : undefined}
            value={rzp.webhookSecret}
            onChange={(e) => setRzp({ ...rzp, webhookSecret: e.currentTarget.value })}
            disabled={ro}
            autoComplete="new-password"
          />
        </SimpleGrid>
        {webhook ? (
          <div>
            <Text size="sm" fw={500}>
              {t('webTrading.set.webhookUrl')}
            </Text>
            <Group gap="xs" wrap="nowrap">
              <Text size="sm" ff="monospace" style={{ wordBreak: 'break-all' }}>
                {webhook}
              </Text>
              <CopyButton value={webhook}>
                {({ copied, copy }) => (
                  <ActionIcon variant="subtle" onClick={copy} aria-label={t('app.copy')}>
                    {copied ? <IconCheck size={16} /> : <IconCopy size={16} />}
                  </ActionIcon>
                )}
              </CopyButton>
            </Group>
            <Text size="xs" c="dimmed">
              {t('webTrading.set.webhookHint')}
            </Text>
          </div>
        ) : null}
        {!ro ? (
          <Button w="fit-content" variant="light" disabled={!rzp.keyId.trim()} loading={saveKeys.isPending} onClick={() => saveKeys.mutate()}>
            {t('webTrading.set.saveKeys')}
          </Button>
        ) : null}
      </Section>

      {!ro ? (
        <Card padding="sm" radius="md" style={{ ...tradeCard, position: 'sticky', bottom: 8, zIndex: 5 }}>
          <Group justify="space-between">
            <Text size="sm" c="dimmed">
              {t('webTrading.set.saveHint')}
            </Text>
            <Button loading={save.isPending} disabled={!s || notLive} onClick={() => save.mutate()}>
              {t('app.save')}
            </Button>
          </Group>
        </Card>
      ) : null}
    </Stack>
  );
}
