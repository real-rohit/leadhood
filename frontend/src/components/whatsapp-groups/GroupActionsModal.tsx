'use client';

import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Badge,
  Button,
  Divider,
  Group,
  Loader,
  Modal,
  MultiSelect,
  NumberInput,
  SegmentedControl,
  Select,
  Stack,
  Switch,
  Text,
  Textarea,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import api from '@/utils/api';
import { OpsFormsService } from '@/services/operations.service';
import { useT } from '@/i18n/app';
import { APP_LANGUAGE_SELECT, type AppLanguage } from '@/i18n/languages';
import { DEFAULT_BOT_REVIEW_OPTIONS, supportDeskService, SUPPORT_DESK_KEYS, type BotReviewOptions } from '@/services/support-desk.service';
import { BotReviewGroupSettings } from './BotReviewGroupSettings';
import { tenantsService } from '@/services/tenants.service';
import { useAuthStore } from '@/store/auth.store';

export type GroupActionConfig = {
  type: 'none' | 'create_product' | 'fill_form' | 'create_task' | 'save_call_recording' | 'make_packing_list' | 'vendor_intake' | 'em_meeting' | 'provide_support' | 'bot_review';
  /** bot_review (F3): card format, reasons, picture of the chat, daily summary, approvers. */
  botReview?: Partial<BotReviewOptions> | null;
  formId: string | null;
  /** provide_support (Leadhood workspace only): the workspace this group supports (own org id = Leadhood team). */
  supportOrgId?: string | null;
  /** make_packing_list: packing list format (null = the org's first active one). */
  templateId?: string | null;
  /** make_packing_list: none = own list, optional = linked when a PI number is given, required = bot asks. */
  packPiLink?: 'none' | 'optional' | 'required';
  /** make_packing_list: post the PDF back in the group. */
  packSendPdf?: boolean;
  /** make_packing_list: also post a CSV file (Excel) of the list in the group. */
  packSendCsv?: boolean;
  /** make_packing_list: Gemini model that reads the photos (null = org default). */
  packModel?: string | null;
  mode: 'confirm' | 'auto';
  allowedMembers: Array<{ jid?: string; phone?: string; name?: string; can?: Array<'start' | 'update'> }>;
  /** Read every member of the group (no list needed). */
  listenToAll?: boolean;
  /** vendor_intake: the person who posts is the vendor. */
  senderIsVendor?: boolean;
  /** Move open chain items forward from this group's messages (alongside `type`). */
  itemUpdates?: { enabled: boolean; templateIds: string[]; mode: 'confirm' | 'auto'; allowOnBehalf: boolean };
  waitSeconds: number;
  instructions?: string;
  shortMessages?: boolean;
  /** fill_form: after saving, name the questions still empty (send them later with the block number). */
  reportMissing?: boolean;
  /** fill_form: after saving, list every saved answer so the sender can check it. */
  showAnswers?: boolean;
  /** fill_form: questions that name the same entry (e.g. a picked Block No). */
  sameEntryKeys?: string[];
  /** Shadow mode: read and save, never post in the group. */
  silent?: boolean;
  /** Language of the bot's replies; null = the org default. */
  replyLanguage?: AppLanguage | null;
  aliases?: Array<{ term: string; meaning: string }>;
  /** create_task: who gets tasks when the message names nobody (null = the sender). */
  defaultAssigneeUserId?: string | null;
  /** create_task: people who also get every task on WhatsApp, with its reminders. */
  alsoTellUserIds?: string[];
  remindBeforeMinutes?: number;
  remindLateEveryHours?: number;
  remindNoDateEveryDays?: number;
};

type Participant = { jid: string; phone: string | null; name: string | null; isAdmin: boolean };

/** The backend keeps at most this many listed members (bigger groups use "listen to everyone"). */
const MAX_ALLOWED_MEMBERS = 100;

const memberKey =(m: { jid?: string | null; phone?: string | null }) => m.phone || m.jid || '';

/**
 * Group actions: what the AI does with this group's messages — create a
 * product on EasyStone, fill an operations form, or turn messages into tasks —
 * and which members it listens to.
 */
export function GroupActionsModal({
  groupId,
  groupName,
  opened,
  onClose,
  onSaved,
}: {
  groupId: string;
  groupName: string;
  opened: boolean;
  onClose: () => void;
  onSaved: (group: any) => void;
}) {
  const { t } = useT();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [participants, setParticipants] = useState<Participant[]>([]);
  const [forms, setForms] = useState<Array<{ id: string; name: string; status: string }>>([]);
  const [type, setType] = useState<GroupActionConfig['type']>('none');
  const [formId, setFormId] = useState<string | null>(null);
  const [packingFormats, setPackingFormats] = useState<Array<{ id: string; name: string }>>([]);
  const [templateId, setTemplateId] = useState<string | null>(null);
  const [packPiLink, setPackPiLink] = useState<NonNullable<GroupActionConfig['packPiLink']>>('none');
  const [packSendPdf, setPackSendPdf] = useState(true);
  const [packSendCsv, setPackSendCsv] = useState(false);
  const [packModel, setPackModel] = useState<string | null>(null);
  const [geminiModels, setGeminiModels] = useState<Array<{ value: string; label: string }>>([]);
  const [mode, setMode] = useState<GroupActionConfig['mode']>('confirm');
  const [allowed, setAllowed] = useState<string[]>([]);
  // Members who may only move items forward, never start new ones (can = ['update']).
  const [updateOnly, setUpdateOnly] = useState<string[]>([]);
  const [chains, setChains] = useState<Array<{ id: string; name: string }>>([]);
  const [itemOn, setItemOn] = useState(false);
  const [itemChains, setItemChains] = useState<string[]>([]);
  const [itemMode, setItemMode] = useState<'confirm' | 'auto'>('auto');
  const [itemOnBehalf, setItemOnBehalf] = useState(true);
  const [waitSeconds, setWaitSeconds] = useState<number>(40);
  const [instructions, setInstructions] = useState('');
  const [shortMessages, setShortMessages] = useState(true);
  const [reportMissing, setReportMissing] = useState(false);
  const [showAnswers, setShowAnswers] = useState(false);
  const [sameEntryKeys, setSameEntryKeys] = useState<string[]>([]);
  const formFieldsQ = useQuery({
    queryKey: ['group-actions-form-fields', formId],
    queryFn: () => OpsFormsService.getForm(formId as string),
    enabled: opened && type === 'fill_form' && !!formId,
    staleTime: 60_000,
  });
  const entryKeyOptions = useMemo(
    () =>
      ((formFieldsQ.data?.fields ?? []) as Array<{ key?: string; label?: string; type?: string }>)
        .filter((f) => f.key && ['text', 'number', 'barcode', 'lookup'].includes(f.type ?? ''))
        .map((f) => ({ value: f.key as string, label: (f.label || f.key) as string })),
    [formFieldsQ.data],
  );
  const [silent, setSilent] = useState(false);
  const [listenToAll, setListenToAll] = useState(false);
  const [senderIsVendor, setSenderIsVendor] = useState(false);
  const [replyLanguage, setReplyLanguage] = useState<string>('');
  const [aliases, setAliases] = useState('');
  const [corrections, setCorrections] = useState<Record<string, string>>({});
  const [resuming, setResuming] = useState<string | null>(null);
  const [runs, setRuns] = useState<Array<Record<string, any>>>([]);
  const [team, setTeam] = useState<Array<{ id: string; name: string }>>([]);
  const [defaultAssignee, setDefaultAssignee] = useState<string | null>(null);
  const [alsoTell, setAlsoTell] = useState<string[]>([]);
  const [remindBefore, setRemindBefore] = useState<number>(60);
  const [remindLate, setRemindLate] = useState<number>(24);
  const [remindNoDate, setRemindNoDate] = useState<number>(2);
  const [supportOrgId, setSupportOrgId] = useState<string | null>(null);
  const [botReview, setBotReview] = useState<BotReviewOptions>(DEFAULT_BOT_REVIEW_OPTIONS);
  const [savedType, setSavedType] = useState<GroupActionConfig['type']>('none');
  const ownOrgId = useAuthStore((s) => s.userProfile?.organizationId ?? null);
  // "Provide support for organisation": only Leadhood workspace owners / admins (GET /support-desk/access).
  const supportAccess = useQuery({
    queryKey: SUPPORT_DESK_KEYS.access,
    queryFn: supportDeskService.access,
    enabled: opened,
    staleTime: 10 * 60_000,
    retry: false,
  });
  const canSupport = supportAccess.data?.allowed === true;
  const tenantsList = useQuery({
    queryKey: ['tenants'],
    queryFn: tenantsService.list,
    enabled: opened && canSupport,
    staleTime: 5 * 60_000,
  });
  const supportOrgOptions = useMemo(() => {
    const opts: Array<{ value: string; label: string }> = [];
    if (ownOrgId) opts.push({ value: ownOrgId, label: t('webSupportDesk.groupAction.ownTeam') });
    for (const x of tenantsList.data?.tenants ?? []) {
      if (x.id !== ownOrgId) opts.push({ value: x.id, label: x.name });
    }
    // Keep a saved workspace even if the list did not return it.
    if (supportOrgId && !opts.some((o) => o.value === supportOrgId)) opts.push({ value: supportOrgId, label: supportOrgId });
    return opts;
  }, [ownOrgId, tenantsList.data, supportOrgId, t]);
  const isReview = type === 'bot_review';
  // Support and bot review groups have their own settings; the generic ones below do not apply.
  const isSupport = type === 'provide_support' || isReview;

  // Gemini models for reading packing list photos (the org's saved key); only needed for that action.
  useEffect(() => {
    if (!opened || type !== 'make_packing_list' || geminiModels.length) return;
    api
      .post<Array<{ value: string; label: string }>>('ai/models', { provider: 'gemini' })
      .then((list) => setGeminiModels(Array.isArray(list) ? list.filter((m) => m?.value) : []))
      .catch(() => undefined);
  }, [opened, type, geminiModels.length]);

  useEffect(() => {
    if (!opened) return;
    let cancelled = false;
    setLoading(true);
    Promise.all([
      api.get<{ items: Participant[]; actionConfig: GroupActionConfig }>(`/whatsapp-groups/${groupId}/participants`),
      api.get<any>('/operations/forms').catch(() => []),
      api.get<{ items: Array<Record<string, any>> }>(`/whatsapp-groups/${groupId}/action-runs`).catch(() => ({ items: [] })),
      api.get<Array<{ id: string; name?: string }>>('/organizations/members').catch(() => []),
      api.get<Array<{ id: string; name: string }>>('/documents/templates', { kind: 'packing_list', activeOnly: true }).catch(() => []),
      api.get<Array<{ id: string; name: string }>>('/task-engine/templates').catch(() => []),
    ])
      .then(([p, f, r, m, pf, ch]) => {
        if (cancelled) return;
        setChains((Array.isArray(ch) ? ch : []).map((c) => ({ id: c.id, name: c.name })));
        const iu = p.actionConfig.itemUpdates;
        setItemOn(!!iu?.enabled);
        setItemChains(iu?.templateIds ?? []);
        setItemMode(iu?.mode ?? 'auto');
        setItemOnBehalf(iu?.allowOnBehalf !== false);
        setUpdateOnly(
          p.actionConfig.allowedMembers
            .filter((x) => Array.isArray(x.can) && !x.can.includes('start'))
            .map(memberKey)
            .filter(Boolean),
        );
        setPackingFormats((Array.isArray(pf) ? pf : []).map((x) => ({ id: x.id, name: x.name })));
        setTemplateId(p.actionConfig.templateId ?? null);
        setPackPiLink(p.actionConfig.packPiLink ?? 'none');
        setPackSendPdf(p.actionConfig.packSendPdf !== false);
        setPackSendCsv(p.actionConfig.packSendCsv === true);
        setPackModel(p.actionConfig.packModel ?? null);
        setTeam((Array.isArray(m) ? m : []).filter((x) => x?.id && x.name).map((x) => ({ id: x.id, name: x.name as string })));
        setDefaultAssignee(p.actionConfig.defaultAssigneeUserId ?? null);
        setAlsoTell(p.actionConfig.alsoTellUserIds ?? []);
        setRemindBefore(p.actionConfig.remindBeforeMinutes ?? 60);
        setRemindLate(p.actionConfig.remindLateEveryHours ?? 24);
        setRemindNoDate(p.actionConfig.remindNoDateEveryDays ?? 2);
        setSupportOrgId(p.actionConfig.supportOrgId ?? null);
        setBotReview({ ...DEFAULT_BOT_REVIEW_OPTIONS, ...(p.actionConfig.botReview ?? {}) });
        setSavedType(p.actionConfig.type);
        setRuns(r?.items || []);
        setCorrections({});
        const cfg = p.actionConfig;
        setParticipants(p.items || []);
        const list = (Array.isArray(f) ? f : f?.items || []) as Array<{ id: string; name: string; status: string }>;
        setForms(list.filter((x) => x.status === 'published'));
        setType(cfg.type);
        setFormId(cfg.formId);
        setMode(cfg.mode);
        setWaitSeconds(cfg.waitSeconds || 40);
        setInstructions(cfg.instructions || '');
        setShortMessages(cfg.shortMessages !== false);
        setReportMissing(cfg.reportMissing === true);
        setShowAnswers(cfg.showAnswers === true);
        setSameEntryKeys(cfg.sameEntryKeys ?? []);
        setSilent(cfg.silent === true);
        setReplyLanguage(cfg.replyLanguage || '');
        setAliases((cfg.aliases || []).map((a) => `${a.term} = ${a.meaning}`).join('\n'));
        setAllowed(cfg.allowedMembers.map(memberKey).filter(Boolean));
        setListenToAll(cfg.listenToAll === true);
        setSenderIsVendor(cfg.senderIsVendor === true);
      })
      .catch((err) =>
        notifications.show({ color: 'danger', message: err?.response?.data?.message || err?.message || t('app.loadFailed') }),
      )
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened, groupId]);

  const memberOptions = useMemo(() => {
    const seen = new Set<string>();
    const opts: Array<{ value: string; label: string }> = [];
    for (const p of participants) {
      const key = memberKey(p);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      const who = p.name || (p.phone ? `+91 ${p.phone}` : p.jid.split('@')[0]);
      opts.push({ value: key, label: `${who}${p.phone && p.name ? ` · ${p.phone}` : ''}${p.isAdmin ? ` (${t('webMore.portfolio.admin')})` : ''}` });
    }
    // Keep already-allowed members even if WhatsApp did not return them this time.
    for (const key of allowed) if (!seen.has(key)) opts.push({ value: key, label: key });
    return opts;
  }, [participants, allowed, t]);

  const save = async () => {
    setSaving(true);
    try {
      const approvedAliases = aliases.split('\n').filter((line) => line.trim()).map((line) => {
        const index = line.indexOf('=');
        const term = line.slice(0, index).trim();
        const meaning = line.slice(index + 1).trim();
        if (index < 1 || !meaning || term.length > 80 || meaning.length > 200) throw new Error(t('webMore.groups.vocabLineError'));
        return { term, meaning };
      });
      if (approvedAliases.length > 50) throw new Error(t('webMore.groups.vocabMaxError'));
      const byKey = new Map(participants.map((p) => [memberKey(p), p]));
      const allowedMembers = allowed.map((key) => {
        const p = byKey.get(key);
        const can = updateOnly.includes(key) ? { can: ['update'] as Array<'start' | 'update'> } : {};
        return p
          ? { jid: p.jid, ...(p.phone ? { phone: p.phone } : {}), ...(p.name ? { name: p.name } : {}), ...can }
          : /^\d+$/.test(key)
            ? { phone: key, ...can }
            : { jid: key, ...can };
      });
      if (itemOn && !isSupport && !itemChains.length) throw new Error(t('webMore.groups.itemPickChain'));
      if (isSupport && !isReview && !supportOrgId) throw new Error(t('webSupportDesk.groupAction.pickWorkspace'));
      const updated = await api.patch<any>(`/whatsapp-groups/${groupId}/action-config`, {
        type,
        formId: type === 'fill_form' ? formId : null,
        templateId: type === 'make_packing_list' ? templateId : null,
        ...(type === 'make_packing_list' ? { packPiLink, packSendPdf, packSendCsv, packModel } : {}),
        mode,
        waitSeconds,
        instructions: instructions.trim(),
        shortMessages,
        reportMissing: type === 'fill_form' && reportMissing,
        showAnswers: type === 'fill_form' && showAnswers,
        sameEntryKeys: type === 'fill_form' ? sameEntryKeys : [],
        silent,
        replyLanguage: (replyLanguage || null) as AppLanguage | null,
        aliases: approvedAliases,
        allowedMembers,
        listenToAll,
        senderIsVendor: type === 'vendor_intake' && senderIsVendor,
        itemUpdates: { enabled: itemOn && !isSupport, templateIds: itemChains, mode: itemMode, allowOnBehalf: itemOnBehalf },
        supportOrgId: isSupport && !isReview ? supportOrgId : null,
        ...(isSupport ? { listenToAll: true, mode: 'auto' } : {}),
        ...(isReview ? { botReview } : {}),
        ...(type === 'create_task'
          ? {
              mode: 'auto',
              defaultAssigneeUserId: defaultAssignee,
              alsoTellUserIds: alsoTell,
              remindBeforeMinutes: remindBefore,
              remindLateEveryHours: remindLate,
              remindNoDateEveryDays: remindNoDate,
            }
          : {}),
        ...(type === 'save_call_recording' || type === 'make_packing_list' ? { mode: 'auto' } : {}),
      });
      notifications.show({ color: 'primary', message: t('webMore.groups.actionsSaved') });
      onSaved(updated);
      onClose();
    } catch (err: any) {
      notifications.show({ color: 'danger', title: t('app.notSaved'), message: err?.response?.data?.message || err?.message || t('app.tryAgain') });
    } finally {
      setSaving(false);
    }
  };

  const resume = async (runId: string) => {
    setResuming(runId);
    try {
      await api.post(`/whatsapp-groups/${groupId}/action-runs/${runId}/resume`, { correction: corrections[runId] || '' });
      notifications.show({ color: 'primary', message: t('webMore.groups.draftResumed') });
      const result = await api.get<{ items: Array<Record<string, any>> }>(`/whatsapp-groups/${groupId}/action-runs`);
      setRuns(result.items || []);
    } catch (err: any) {
      notifications.show({ color: 'danger', message: err?.response?.data?.message || err?.message || t('webMore.groups.resumeFailed') });
    } finally { setResuming(null); }
  };

  return (
    <Modal opened={opened} onClose={onClose} title={t('webMore.groups.aiActionsFor', { name: groupName })} size="lg">
      {loading ? (
        <Group justify="center" py="xl">
          <Loader size="sm" />
        </Group>
      ) : (
        <Stack gap="md">
          <Select
            label={t('webMore.groups.whatToDo')}
            data={[
              { value: 'none', label: t('webMore.groups.tNone') },
              { value: 'create_product', label: t('webMore.groups.tProduct') },
              { value: 'fill_form', label: t('webMore.groups.tForm') },
              { value: 'create_task', label: t('webMore.groups.tTask') },
              { value: 'save_call_recording', label: t('webMore.groups.tRecording') },
              { value: 'make_packing_list', label: t('webMore.groups.tPacking') },
              { value: 'vendor_intake', label: t('webMore.groups.tVendorIntake') },
              { value: 'em_meeting', label: t('webMore.groups.tEmMeeting') },
              { value: 'bot_review', label: t('webBotReviewGroup.type') },
              ...(canSupport || type === 'provide_support' ? [{ value: 'provide_support', label: t('webSupportDesk.groupAction.type') }] : []),
            ]}
            value={type}
            onChange={(v) => setType((v as GroupActionConfig['type']) || 'none')}
            allowDeselect={false}
          />
          {type === 'fill_form' && (
            <Select
              label={t('webMore.groups.form')}
              placeholder={forms.length ? t('webMore.groups.chooseForm') : t('webMore.groups.noForms')}
              data={forms.map((f) => ({ value: f.id, label: f.name }))}
              value={formId}
              onChange={setFormId}
              searchable
            />
          )}
          {isReview && (
            <BotReviewGroupSettings groupId={groupId} value={botReview} onChange={setBotReview} team={team} savedAsBotReview={savedType === 'bot_review'} />
          )}
          {type === 'provide_support' && (
            <>
              <Select
                label={t('webSupportDesk.groupAction.workspace')}
                placeholder={t('webSupportDesk.groupAction.workspacePh')}
                data={supportOrgOptions}
                value={supportOrgId}
                onChange={setSupportOrgId}
                searchable
                required
                nothingFoundMessage={t('webSupportDesk.groupAction.noWorkspace')}
                rightSection={tenantsList.isLoading ? <Loader size="xs" /> : undefined}
              />
              <Alert color="primary" variant="light">
                {t('webSupportDesk.groupAction.help')}
              </Alert>
            </>
          )}
          {!isSupport && (
          <>
          <Divider label={t('webMore.groups.itemTitle')} labelPosition="left" />
          <Switch
            label={t('webMore.groups.itemOn')}
            description={t('webMore.groups.itemHelp')}
            checked={itemOn}
            onChange={(e) => setItemOn(e.currentTarget.checked)}
          />
          {itemOn && (
            <>
              <MultiSelect
                label={t('webMore.groups.itemChains')}
                data={chains.map((c) => ({ value: c.id, label: c.name }))}
                value={itemChains}
                onChange={(v) => setItemChains(v.slice(0, 10))}
                searchable
                maxValues={10}
              />
              <Select
                label={t('webMore.groups.itemMode')}
                data={[
                  { value: 'auto', label: t('webMore.groups.itemModeAuto') },
                  { value: 'confirm', label: t('webMore.groups.itemModeConfirm') },
                ]}
                value={itemMode}
                onChange={(v) => setItemMode(v === 'confirm' ? 'confirm' : 'auto')}
                allowDeselect={false}
              />
              <Switch
                label={t('webMore.groups.itemOnBehalf')}
                description={t('webMore.groups.itemOnBehalfHelp')}
                checked={itemOnBehalf}
                onChange={(e) => setItemOnBehalf(e.currentTarget.checked)}
              />
              <Alert color="caution" variant="light">
                {t('webMore.groups.itemAiCost')}
              </Alert>
            </>
          )}
          </>
          )}
          {type === 'create_task' && (
            <>
              <Select
                label={t('webMore.groups.defaultAssignee')}
                description={t('webMore.groups.defaultAssigneeHelp')}
                placeholder={t('webMore.groups.theSender')}
                data={team.map((m) => ({ value: m.id, label: m.name }))}
                value={defaultAssignee}
                onChange={setDefaultAssignee}
                searchable
                clearable
              />
              <MultiSelect
                label={t('webMore.groups.alsoTell')}
                description={t('webMore.groups.alsoTellHelp')}
                placeholder={alsoTell.length ? undefined : t('webMore.groups.alsoTellNobody')}
                data={team.map((m) => ({ value: m.id, label: m.name }))}
                value={alsoTell}
                onChange={setAlsoTell}
                maxValues={5}
                searchable
                clearable
              />
              <Text size="sm" fw={500}>
                {t('webMore.groups.remindTitle')}
              </Text>
              <Text size="xs" c="dimmed" mt={-8}>
                {t('webMore.groups.remindHelp')}
              </Text>
              <Group grow align="flex-start">
                <NumberInput
                  label={t('webMore.groups.remindBefore')}
                  value={remindBefore}
                  onChange={(v) => setRemindBefore(Math.max(0, Math.min(1440, Number(v) || 0)))}
                  min={0}
                  max={1440}
                  step={15}
                />
                <NumberInput
                  label={t('webMore.groups.remindLate')}
                  value={remindLate}
                  onChange={(v) => setRemindLate(Math.max(0, Math.min(168, Number(v) || 0)))}
                  min={0}
                  max={168}
                />
                <NumberInput
                  label={t('webMore.groups.remindNoDate')}
                  value={remindNoDate}
                  onChange={(v) => setRemindNoDate(Math.max(0, Math.min(30, Number(v) || 0)))}
                  min={0}
                  max={30}
                />
              </Group>
              <Alert color="primary" variant="light">
                {t('webMore.groups.taskHelp')}
              </Alert>
            </>
          )}
          {type === 'make_packing_list' && (
            <>
              <Select
                label={t('webMore.groups.packFormat')}
                description={t('webMore.groups.packFormatHelp')}
                placeholder={packingFormats.length ? t('webMore.groups.packFirstFormat') : t('webMore.groups.packNoFormats')}
                data={packingFormats.map((f) => ({ value: f.id, label: f.name }))}
                value={templateId}
                onChange={setTemplateId}
                clearable
              />
              <Select
                label={t('webMore.groups.packPiLink')}
                data={[
                  { value: 'none', label: t('webMore.groups.packPiNone') },
                  { value: 'optional', label: t('webMore.groups.packPiOptional') },
                  { value: 'required', label: t('webMore.groups.packPiRequired') },
                ]}
                value={packPiLink}
                onChange={(v) => setPackPiLink((v as typeof packPiLink) || 'none')}
                allowDeselect={false}
              />
              <Select
                label={t('webMore.groups.packModel')}
                description={t('webMore.groups.packModelHelp')}
                placeholder={t('webMore.groups.packModelDefault')}
                data={geminiModels}
                value={packModel}
                onChange={setPackModel}
                searchable
                clearable
              />
              <Switch
                label={t('webMore.groups.packSendPdf')}
                description={t('webMore.groups.packSendPdfHelp')}
                checked={packSendPdf}
                onChange={(e) => setPackSendPdf(e.currentTarget.checked)}
              />
              <Switch
                label={t('webMore.groups.packSendCsv')}
                description={t('webMore.groups.packSendCsvHelp')}
                checked={packSendCsv}
                onChange={(e) => setPackSendCsv(e.currentTarget.checked)}
              />
              <Alert color="primary" variant="light" title={t('webMore.groups.packHowTitle')}>
                <Text size="sm" component="div">
                  <ul style={{ margin: 0, paddingLeft: 18 }}>
                    <li>{t('webMore.groups.pack1')}</li>
                    <li>{t('webMore.groups.packPhone')}</li>
                    {packPiLink !== 'none' && <li>{t(packPiLink === 'required' ? 'webMore.groups.pack2' : 'webMore.groups.pack2Optional')}</li>}
                    <li>{t(packSendPdf ? 'webMore.groups.pack3Pdf' : 'webMore.groups.pack3')}</li>
                    <li>{t(packSendPdf ? 'webMore.groups.pack4Pdf' : 'webMore.groups.pack4')}</li>
                  </ul>
                </Text>
              </Alert>
            </>
          )}
          {type === 'vendor_intake' && (
            <Alert color="primary" variant="light" title={t('webMore.groups.vendorHowTitle')}>
              <Text size="sm" component="div">
                <ul style={{ margin: 0, paddingLeft: 18 }}>
                  <li>{t('webMore.groups.vendor1')}</li>
                  <li>{t('webMore.groups.vendor2')}</li>
                  <li>{t('webMore.groups.vendor3')}</li>
                  <li>{t('webMore.groups.vendor4')}</li>
                </ul>
              </Text>
            </Alert>
          )}
          {type === 'vendor_intake' && (
            <Switch
              label={t('webMore.groups.senderIsVendor')}
              description={senderIsVendor ? t('webMore.groups.senderIsVendorOn') : t('webMore.groups.senderIsVendorOff')}
              checked={senderIsVendor}
              onChange={(e) => setSenderIsVendor(e.currentTarget.checked)}
            />
          )}
          {type === 'save_call_recording' && (
            <Alert color="primary" variant="light" title={t('webMore.groups.recHowTitle')}>
              <Stack gap={6}>
                <Text size="sm">{t('webMore.groups.recIntro')}</Text>
                <Text size="sm" component="div">
                  <ul style={{ margin: 0, paddingLeft: 18 }}>
                    <li>{t('webMore.groups.rec1')}</li>
                    <li>{t('webMore.groups.rec2')}</li>
                    <li>{t('webMore.groups.rec3')}</li>
                    <li>{t('webMore.groups.rec4')}</li>
                    <li>{t('webMore.groups.rec5')}</li>
                  </ul>
                </Text>
                <Text size="sm">
                  {t('webMore.groups.recReply')}
                </Text>
                <Text size="xs" c="dimmed">
                  {t('webMore.groups.recMatch')}
                </Text>
              </Stack>
            </Alert>
          )}
          {!isSupport && (type !== 'none' || itemOn) && (
            <>
              {type !== 'create_task' && type !== 'save_call_recording' && type !== 'make_packing_list' && (
              <>
              <div>
                <Text size="sm" fw={500} mb={4}>
                  {t('webMore.groups.beforeSaving')}
                </Text>
                <SegmentedControl
                  fullWidth
                  value={mode}
                  onChange={(v) => setMode(v as GroupActionConfig['mode'])}
                  data={[
                    { value: 'confirm', label: t('webMore.groups.modeConfirm') },
                    { value: 'auto', label: t('webMore.groups.modeAuto') },
                  ]}
                />
                <Text size="xs" c="dimmed" mt={4}>
                  {t('webMore.groups.modeHelp')}
                </Text>
              </div>
              <Select
                label={t('webMore.groups.replyLang')}
                description={t('webMore.groups.replyLangHelp')}
                value={replyLanguage}
                onChange={(v) => setReplyLanguage(v || '')}
                allowDeselect={false}
                data={[
                  { value: '', label: t('webMore.groups.replyLangDefault') },
                  ...APP_LANGUAGE_SELECT,
                ]}
              />
              <Switch
                label={t('webMore.groups.silent')}
                description={silent ? t('webMore.groups.silentOn') : t('webMore.groups.silentOff')}
                checked={silent}
                onChange={(e) => setSilent(e.currentTarget.checked)}
              />
              <Switch
                label={t('webMore.groups.shortMsgs')}
                description={shortMessages ? t('webMore.groups.shortOn') : t('webMore.groups.shortOff')}
                checked={shortMessages}
                onChange={(e) => setShortMessages(e.currentTarget.checked)}
              />
              {type === 'fill_form' && (
                <Switch
                  label={t('webMore.groups.reportMissing')}
                  description={t('webMore.groups.reportMissingHelp')}
                  checked={reportMissing}
                  onChange={(e) => setReportMissing(e.currentTarget.checked)}
                />
              )}
              {type === 'fill_form' && (
                <Switch
                  label={t('webMore.groups.showAnswers')}
                  description={t('webMore.groups.showAnswersHelp')}
                  checked={showAnswers}
                  onChange={(e) => setShowAnswers(e.currentTarget.checked)}
                />
              )}
              {type === 'fill_form' && formId && (
                <MultiSelect
                  label={t('webMore.groups.sameEntry')}
                  description={t('webMore.groups.sameEntryHelp')}
                  data={entryKeyOptions}
                  value={sameEntryKeys}
                  onChange={(v) => setSameEntryKeys(v.slice(0, 3))}
                  maxValues={3}
                  searchable
                  clearable
                />
              )}
              <NumberInput
                label={t('webMore.groups.waitLabel')}
                description={t('webMore.groups.waitHelp')}
                value={waitSeconds}
                onChange={(v) => setWaitSeconds(Math.min(300, Math.max(10, Number(v) || 40)))}
                min={10}
                max={300}
                step={5}
                suffix=" s"
              />
              </>
              )}
              {type !== 'save_call_recording' && (
              <>
              <Textarea
                label={t('webMore.groups.instrLabel')}
                description={t('webMore.groups.instrHelp')}
                placeholder={t(type === 'make_packing_list' ? 'webMore.groups.packInstrPh' : 'webMore.groups.instrPh')}
                value={instructions}
                onChange={(e) => setInstructions(e.currentTarget.value.slice(0, 2000))}
                autosize
                minRows={2}
                maxRows={8}
              />
              {instructions.length > 1800 && (
                <Text size="xs" c="dimmed" mt={-8}>
                  {instructions.length} / 2000
                </Text>
              )}
              <Textarea
                label={t('webMore.groups.vocabLabel')}
                description={t('webMore.groups.vocabHelp')}
                value={aliases}
                onChange={(e) => setAliases(e.currentTarget.value)}
                autosize minRows={2} maxRows={8}
                placeholder={'party = vendor name\nMoshin = Mohsin'}
              />
              </>
              )}
              <Switch
                label={t('webMore.groups.listenAll')}
                description={listenToAll ? t('webMore.groups.listenAllOn') : t('webMore.groups.listenAllOff')}
                checked={listenToAll}
                onChange={(e) => setListenToAll(e.currentTarget.checked)}
              />
              <MultiSelect
                label={listenToAll ? t('webMore.groups.listenAllListLabel') : t('webMore.groups.listenLabel')}
                description={listenToAll ? t('webMore.groups.listenAllListHelp') : t('webMore.groups.listenHelp')}
                placeholder={allowed.length ? '' : t('webMore.groups.pickMembers')}
                data={memberOptions}
                value={allowed}
                onChange={setAllowed}
                maxValues={MAX_ALLOWED_MEMBERS}
                searchable
                clearable
                nothingFoundMessage={t('webMore.groups.noMembers')}
              />
              {itemOn && type !== 'none' && (
                <MultiSelect
                  label={t('webMore.groups.updateOnlyLabel')}
                  description={t('webMore.groups.updateOnlyHelp')}
                  data={memberOptions.filter((o) => allowed.includes(o.value))}
                  value={updateOnly.filter((k) => allowed.includes(k))}
                  onChange={setUpdateOnly}
                  searchable
                  clearable
                />
              )}
              {allowed.length === 0 && !listenToAll && (
                <Alert color="caution" variant="light">
                  {t('webMore.groups.noMembersPicked')}
                </Alert>
              )}
            </>
          )}
          {runs.length > 0 && (
            <>
              <Divider label={t('webMore.groups.recentActions')} labelPosition="left" />
              <Stack gap={6}>
                {runs.slice(0, 10).map((r) => (
                  <Stack key={r.id} gap={6}>
                  <Group justify="space-between" wrap="nowrap" align="flex-start">
                    <div style={{ minWidth: 0 }}>
                      <Text size="sm" truncate>
                        {r.sender_name || r.sender_phone} · {(r.fields?.texts?.[0] || '').slice(0, 60) || t('webMore.groups.nMedia', { n: r.fields?.media ?? 0 })}
                      </Text>
                      {(r.error || r.result?.question) && (
                        <Text size="xs" c="dimmed" lineClamp={2}>
                          {r.error || r.result?.question}
                        </Text>
                      )}
                    </div>
                    <Group gap={6} wrap="nowrap">
                      <Badge
                        size="sm"
                        variant="light"
                        color={r.status === 'saved' || r.status === 'edited' ? 'primary' : r.status === 'failed' ? 'danger' : r.status === 'cancelled' || r.status === 'undone' || r.status === 'deleted' ? 'neutral' : 'caution'}
                      >
                        {({
                          saved: t('webMore.groups.rSaved'),
                          edited: t('webMore.groups.rEdited'),
                          failed: t('webMore.groups.rFailed'),
                          cancelled: t('webMore.groups.rCancelled'),
                          undone: t('webMore.groups.rUndone'),
                          deleted: t('webMore.groups.rDeleted'),
                        } as Record<string, string>)[r.status] || r.status}
                      </Badge>
                      <Text size="xs" c="dimmed">
                        {new Date(r.updated_at || r.created_at).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                      </Text>
                    </Group>
                  </Group>
                  {r.result?.evidence && Object.keys(r.result.evidence).length > 0 && (
                    <details>
                      <summary style={{ cursor: 'pointer', fontSize: 12 }}>{t('webMore.groups.evidence')}</summary>
                      {Object.entries(r.result.evidence).map(([key, raw]) => {
                        const evidence = raw as { quote?: string; certainty?: string; sourceIds?: string[] };
                        return <Text key={key} size="xs" mt={4}>{key}: {evidence.quote || t('webMore.groups.sourceUnclear')} · {evidence.certainty === 'clear' ? t('webMore.groups.aiRead') : t('webMore.groups.needsClarify')}</Text>;
                      })}
                    </details>
                  )}
                  {r.fields?.recoverable && (
                    <Group align="flex-end" wrap="nowrap">
                      <Textarea style={{ flex: 1 }} label={t('webMore.groups.correctResume')} placeholder={t('webMore.groups.correctPh')} maxLength={2000} value={corrections[r.id] || ''} onChange={(e) => setCorrections((old) => ({ ...old, [r.id]: e.currentTarget.value }))} />
                      <Button size="xs" loading={resuming === r.id} disabled={resuming !== null} onClick={() => resume(r.id)}>{t('webMore.broadcasts.resume')}</Button>
                    </Group>
                  )}
                  </Stack>
                ))}
              </Stack>
            </>
          )}
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>
              {t('app.cancel')}
            </Button>
            <Button onClick={save} loading={saving} disabled={(type === 'fill_form' && !formId) || (type === 'provide_support' && !supportOrgId)}>
              {t('app.save')}
            </Button>
          </Group>
        </Stack>
      )}
    </Modal>
  );
}
