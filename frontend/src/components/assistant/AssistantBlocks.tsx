'use client';

import { useEffect, useState } from 'react';
import { WhatsappConnectCard } from './WhatsappConnectCard';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import {
  ActionIcon,
  Avatar,
  Badge,
  Box,
  Button,
  Group,
  Image,
  Progress,
  ScrollArea,
  Stack,
  Text,
  Tooltip,
  UnstyledButton,
} from '@mantine/core';
import {
  IconAlertTriangle,
  IconArrowRight,
  IconBox,
  IconBrandWhatsapp,
  IconCamera,
  IconCheck,
  IconChecklist,
  IconCircleCheck,
  IconCircleX,
  IconClock,
  IconExternalLink,
  IconMessageCircle,
  IconPhoneCall,
  IconPlayerPlay,
  IconPlayerSkipForward,
  IconQuote,
  IconShieldCheck,
  IconUser,
  IconX,
} from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import { useT } from '@/i18n/app';
import {
  ASSISTANT_KEYS,
  AssistantService,
  type AssistantBlock,
  type Briefing,
  type AssistantMessage,
  type ChatRequest,
  type DirectiveProgress,
  type LeadCard,
  type TaskCard,
} from '@/services/assistant.service';
import { agentLinks, openTargetHref, telHref } from './links';
import { FormReviewCard } from './FormReviewCard';
import type { CameraRequest } from './CameraModal';
import { PulseCard } from './PulseCard';
import { EditionMasthead, PlanTimeline, RecapCard, TeamBoard } from './EditionBlocks';
import { AutopilotCard } from './AutopilotCard';
import { RestateCard } from './instructions/RestateCard';
import { celebrate } from './celebrate';
import { tapSound } from './sounds';
import { VoicePlayer } from './VoiceNote';
import { ReplyDraftButton } from './ReplyDraftButton';
import { QuestionCard } from './QuestionCard';
import { CompanionBlock, isCompanionBlock, okRateFrom } from './cards/CompanionBlock';
import type { CompanionCtx } from './cards/cardKit';
import { runAssist } from './panel/assistClient';

export type PulsePerson = { userId: string; name: string; overdue: number; hotWaiting: number };

/** What the blocks may ask the screen to do. */
export type AgentActions = {
  send: (text: string, context?: ChatRequest['context']) => void;
  appendMessages: (messages: AssistantMessage[]) => void;
  openCall: (lead: LeadCard, brief?: string | null) => void;
  openProducts: (lead: LeadCard, preselectedIds: string[]) => void;
  openCamera: (request: CameraRequest) => void;
  busy: boolean;
  /** Owner/admin: pulse shows the org + "Needs a push". */
  canDirect: boolean;
  /** Owner/admin: open the instruction composer for a member who is behind. */
  nudge: (person: PulsePerson, text?: string) => void;
  /** Open the focused Power Hour (plan header button). */
  openPowerHour?: () => void;
};

/** Where a block sits, so it can act in context. */
export type BlockPlace = {
  /** A leads block right after a directive works that directive. */
  directiveId?: string;
  /** A question card's linked leads (the edition hands over the leads block after it). */
  questionLeads?: LeadCard[];
  /** Today's edition (plan shows the "now" line). */
  isToday?: boolean;
};

function timeAgo(iso: string | null | undefined, locale: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const diff = (Date.now() - d.getTime()) / 1000;
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  const abs = Math.abs(diff);
  if (abs < 3600) return rtf.format(-Math.round(diff / 60), 'minute');
  if (abs < 86400) return rtf.format(-Math.round(diff / 3600), 'hour');
  return rtf.format(-Math.round(diff / 86400), 'day');
}

function dueText(iso: string | null | undefined, locale: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString(locale, {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function initials(name: string) {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase())
      .join('') || '?'
  );
}

/* ---------- Leads ---------- */

const HEALTH_LABEL = {
  hot: 'webAgent.health.hot',
  risk: 'webAgent.health.risk',
  cold: 'webAgent.health.cold',
} as const;

const HEALTH_WHY = {
  replied: 'webAgent.healthWhy.replied',
  engaged: 'webAgent.healthWhy.engaged',
  unanswered: 'webAgent.healthWhy.unanswered',
  followup_missed: 'webAgent.healthWhy.followup_missed',
  quiet: 'webAgent.healthWhy.quiet',
} as const;

/** Rule-made hot / at risk / cold tag next to the stage; the tooltip says why. Unknown values show nothing. */
export function HealthPill({
  health,
  why,
  size = 'xs',
}: {
  health?: LeadCard['health'] | string | null;
  why?: LeadCard['healthWhy'] | string | null;
  size?: 'xs' | 'sm';
}) {
  const { t } = useT();
  if (!health || !(health in HEALTH_LABEL)) return null;
  const key = health as keyof typeof HEALTH_LABEL;
  const whyKey = why && why in HEALTH_WHY ? HEALTH_WHY[why as keyof typeof HEALTH_WHY] : null;
  const label = t(HEALTH_LABEL[key]);
  const reason = whyKey ? t(whyKey) : null;
  const pill = (
    <span
      className={`vq-health vq-health--${key} vq-health--${size}`}
      aria-label={reason ? `${label}: ${reason}` : label}
      tabIndex={reason ? 0 : undefined}
    >
      {key === 'hot' ? <span className="vq-health__dot" aria-hidden /> : null}
      {label}
    </span>
  );
  return reason ? (
    <Tooltip label={reason} withArrow openDelay={150} events={{ hover: true, focus: true, touch: true }}>
      {pill}
    </Tooltip>
  ) : (
    pill
  );
}

export function LeadRow({
  lead,
  actions,
}: {
  lead: LeadCard;
  actions: AgentActions;
}) {
  const { t, locale } = useT();
  const router = useRouter();
  const sub = [lead.city, lead.country].filter(Boolean).join(', ');
  return (
    <div
      className="vq-lead-row"
      role="button"
      tabIndex={0}
      onClick={() =>
        actions.send(t('webAgent.ask.showLead', { name: lead.name }), {
          leadId: lead.id,
        })
      }
      onKeyDown={(e) => {
        if (e.key === 'Enter')
          actions.send(t('webAgent.ask.showLead', { name: lead.name }), {
            leadId: lead.id,
          });
      }}
    >
      <Avatar
        size={34}
        radius="xl"
        color={lead.done ? 'success' : 'primary'}
        variant="light"
        aria-label={lead.done ? t('webAgent.lead.worked') : undefined}
      >
        {lead.done ? <IconCheck size={16} /> : initials(lead.name)}
      </Avatar>
      <Box style={{ flex: 1, minWidth: 0 }}>
        <Group gap={6} wrap="nowrap">
          <Text size="sm" fw={600} truncate c={lead.done ? 'dimmed' : undefined}>
            {lead.name}
          </Text>
          {lead.stage ? (
            <Badge
              size="xs"
              variant="light"
              color="primary"
              style={{ flex: 'none' }}
            >
              {lead.stage}
            </Badge>
          ) : null}
          <HealthPill health={lead.health} why={lead.healthWhy} />
        </Group>
        <Text size="xs" c="dimmed" truncate>
          {lead.reason || lead.lastMessage || sub || lead.phone || ''}
          {lead.lastMessageAt
            ? ` · ${timeAgo(lead.lastMessageAt, locale)}`
            : ''}
        </Text>
      </Box>
      <Group gap={2} wrap="nowrap" onClick={(e) => e.stopPropagation()}>
        <ReplyDraftButton lead={lead} actions={actions} compact />
        {lead.phone ? (
          <Tooltip label={t('webAgent.lead.call')}>
            <ActionIcon
              variant="subtle"
              color="success"
              onClick={() => actions.openCall(lead)}
              aria-label={t('webAgent.lead.call')}
            >
              <IconPhoneCall size={16} />
            </ActionIcon>
          </Tooltip>
        ) : null}
        <Tooltip
          label={
            lead.conversationId
              ? t('webAgent.lead.openChat')
              : t('webAgent.lead.openLead')
          }
        >
          <ActionIcon
            variant="subtle"
            color="neutral"
            aria-label={
              lead.conversationId
                ? t('webAgent.lead.openChat')
                : t('webAgent.lead.openLead')
            }
            onClick={() =>
              router.push(
                lead.conversationId
                  ? agentLinks.chat(lead.conversationId)
                  : agentLinks.lead(lead.id),
              )
            }
          >
            {lead.conversationId ? (
              <IconMessageCircle size={16} />
            ) : (
              <IconUser size={16} />
            )}
          </ActionIcon>
        </Tooltip>
      </Group>
    </div>
  );
}

function LeadsBlock({
  block,
  actions,
  directiveId,
}: {
  block: Extract<AssistantBlock, { type: 'leads' }>;
  actions: AgentActions;
  directiveId?: string;
}) {
  const { t } = useT();
  const [all, setAll] = useState(false);
  // Leads someone already worked on (instruction lists) go after the open ones.
  const ordered = block.leads.some((l) => l.done)
    ? [...block.leads.filter((l) => !l.done), ...block.leads.filter((l) => l.done)]
    : block.leads;
  const shown = all ? ordered : ordered.slice(0, 6);
  return (
    <div className="vq-card">
      <Group justify="space-between" mb={6} wrap="nowrap">
        <Text fw={700} size="sm">
          {block.title}
        </Text>
        <Badge variant="light" color="neutral">
          {block.leads.length}
        </Badge>
      </Group>
      {block.leads.length === 0 ? (
        <Text size="sm" c="dimmed">
          {t('webAgent.lead.none')}
        </Text>
      ) : (
        <Stack gap={0}>
          {shown.map((lead) => (
            <LeadRow key={lead.id} lead={lead} actions={actions} />
          ))}
        </Stack>
      )}
      <Group justify="space-between" mt={8}>
        {block.leads.length > 6 ? (
          <Button
            size="compact-sm"
            variant="subtle"
            onClick={() => setAll((v) => !v)}
          >
            {all
              ? t('webAgent.common.showLess')
              : t('webAgent.common.showAll', { n: block.leads.length })}
          </Button>
        ) : (
          <span />
        )}
        {block.queue && block.leads.length ? (
          <Button
            size="sm"
            radius="xl"
            leftSection={<IconPlayerPlay size={16} />}
            disabled={actions.busy}
            onClick={() =>
              directiveId
                ? actions.send(t('webAgent.ask.startDirective'), { directiveId })
                : actions.send(t('webAgent.ask.startQueue'))
            }
          >
            {t('webAgent.lead.startOneByOne')}
          </Button>
        ) : null}
      </Group>
    </div>
  );
}

function LeadFocusBlock({
  block,
  actions,
}: {
  block: Extract<AssistantBlock, { type: 'lead' }>;
  actions: AgentActions;
}) {
  const { t, locale } = useT();
  const router = useRouter();
  const { lead } = block;
  const place = [lead.city, lead.country].filter(Boolean).join(', ');
  const ctx = { leadId: lead.id };
  return (
    <div className="vq-card vq-card--focus">
      <Stack gap="sm">
        {block.total ? (
          <Group gap={8} wrap="nowrap">
            <Text size="xs" c="dimmed" fw={600}>
              {t('webAgent.lead.progress', {
                n: block.index ?? 1,
                total: block.total,
              })}
            </Text>
            <Progress
              value={((block.index ?? 1) / block.total) * 100}
              size="sm"
              radius="xl"
              style={{ flex: 1 }}
              color="primary"
            />
          </Group>
        ) : null}
        <Group wrap="nowrap" align="flex-start">
          <Avatar size={48} radius="xl" color="primary">
            {initials(lead.name)}
          </Avatar>
          <Box style={{ flex: 1, minWidth: 0 }}>
            <Group gap={6}>
              <Text fw={750} size="lg">
                {lead.name}
              </Text>
              {lead.stage ? (
                <Badge variant="light" color="primary">
                  {lead.stage}
                </Badge>
              ) : null}
              <HealthPill health={lead.health} why={lead.healthWhy} size="sm" />
            </Group>
            <Text size="sm" c="dimmed">
              {[lead.phone, place, lead.assignedToName]
                .filter(Boolean)
                .join(' · ')}
            </Text>
          </Box>
        </Group>

        {block.brief || lead.reason ? (
          <Box
            p="sm"
            style={{
              borderRadius: 10,
              background: 'var(--color-action-primary-faint)',
              border: '1px solid var(--color-action-primary-soft)',
            }}
          >
            <Text size="sm">{block.brief || lead.reason}</Text>
          </Box>
        ) : null}

        <Stack gap={4}>
          {lead.productInterest ? (
            <Text size="sm">
              <Text span c="dimmed">
                {t('webAgent.lead.interest')}:{' '}
              </Text>
              {lead.productInterest}
            </Text>
          ) : null}
          {lead.lastMessage ? (
            <Text size="sm" lineClamp={2}>
              <Text span c="dimmed">
                {t('webAgent.lead.lastMessage')}
                {lead.lastMessageAt
                  ? ` (${timeAgo(lead.lastMessageAt, locale)})`
                  : ''}
                :{' '}
              </Text>
              {lead.lastMessage}
            </Text>
          ) : null}
          {lead.nextFollowupAt ? (
            <Text size="sm">
              <Text span c="dimmed">
                {t('webAgent.lead.followup')}:{' '}
              </Text>
              {dueText(lead.nextFollowupAt, locale)}
            </Text>
          ) : null}
        </Stack>

        <Group gap={8}>
          <Button
            radius="xl"
            color="success"
            leftSection={<IconPhoneCall size={16} />}
            disabled={!lead.phone}
            onClick={() => actions.openCall(lead, block.brief)}
          >
            {t('webAgent.lead.call')}
          </Button>
          <ReplyDraftButton lead={lead} actions={actions} />
          <Button
            radius="xl"
            variant="light"
            color="success"
            leftSection={<IconBrandWhatsapp size={16} />}
            disabled={actions.busy}
            onClick={() =>
              actions.send(t('webAgent.ask.whatsapp', { name: lead.name }), ctx)
            }
          >
            {t('webAgent.lead.whatsapp')}
          </Button>
          <Button
            radius="xl"
            variant="light"
            leftSection={<IconBox size={16} />}
            onClick={() => actions.openProducts(lead, [])}
          >
            {t('webAgent.lead.products')}
          </Button>
          <Button
            radius="xl"
            variant="default"
            leftSection={
              lead.conversationId ? (
                <IconMessageCircle size={16} />
              ) : (
                <IconUser size={16} />
              )
            }
            onClick={() =>
              router.push(
                lead.conversationId
                  ? agentLinks.chat(lead.conversationId)
                  : agentLinks.lead(lead.id),
              )
            }
          >
            {lead.conversationId
              ? t('webAgent.lead.openChat')
              : t('webAgent.lead.openLead')}
          </Button>
        </Group>
        <Group gap={8} justify="flex-end">
          <Button
            size="sm"
            variant="subtle"
            color="success"
            leftSection={<IconCheck size={16} />}
            disabled={actions.busy}
            onClick={() =>
              actions.send(t('webAgent.ask.leadDone', { name: lead.name }), ctx)
            }
          >
            {t('webAgent.lead.done')}
          </Button>
          <Button
            size="sm"
            variant="light"
            rightSection={<IconPlayerSkipForward size={16} />}
            disabled={actions.busy}
            onClick={() => actions.send(t('webAgent.ask.next'))}
          >
            {t('webAgent.lead.next')}
          </Button>
        </Group>
      </Stack>
    </div>
  );
}

/* ---------- Tasks ---------- */

export function TaskRow({
  task,
  actions,
}: {
  task: TaskCard;
  actions: AgentActions;
}) {
  const { t, locale } = useT();
  const router = useRouter();
  return (
    <Group wrap="nowrap" gap={10} py={6} px={4} align="center">
      <Box
        style={{
          width: 8,
          height: 8,
          borderRadius: 8,
          flex: 'none',
          background: task.overdue
            ? 'var(--color-status-danger-fg)'
            : 'var(--color-status-info-fg)',
        }}
      />
      <Box style={{ flex: 1, minWidth: 0 }}>
        <Text size="sm" fw={600} lineClamp={2}>
          {task.title}
        </Text>
        <Group gap={6}>
          {task.leadName ? (
            <Text size="xs" c="dimmed" truncate>
              {task.leadName}
            </Text>
          ) : null}
          {task.dueAt ? (
            <Text size="xs" c={task.overdue ? 'danger' : 'dimmed'}>
              <IconClock size={11} style={{ verticalAlign: -1 }} />{' '}
              {dueText(task.dueAt, locale)}
            </Text>
          ) : null}
          {task.overdue ? (
            <Badge size="xs" color="danger" variant="light">
              {t('webAgent.task.overdue')}
            </Badge>
          ) : null}
        </Group>
      </Box>
      <Group gap={2} wrap="nowrap">
        {task.phone ? (
          <Tooltip label={t('webAgent.lead.call')}>
            <ActionIcon
              variant="subtle"
              color="success"
              aria-label={t('webAgent.lead.call')}
              onClick={() =>
                actions.openCall({
                  id: task.leadId ?? '',
                  name: task.leadName || task.title,
                  displayName: task.leadName || task.title,
                  phone: task.phone,
                  conversationId: task.conversationId,
                })
              }
            >
              <IconPhoneCall size={16} />
            </ActionIcon>
          </Tooltip>
        ) : null}
        {task.conversationId ? (
          <Tooltip label={t('webAgent.lead.openChat')}>
            <ActionIcon
              variant="subtle"
              color="neutral"
              aria-label={t('webAgent.lead.openChat')}
              onClick={() => router.push(agentLinks.chat(task.conversationId!))}
            >
              <IconMessageCircle size={16} />
            </ActionIcon>
          </Tooltip>
        ) : null}
        <Tooltip label={t('webAgent.task.markDone')}>
          <ActionIcon
            variant="subtle"
            color="success"
            aria-label={t('webAgent.task.markDone')}
            disabled={actions.busy}
            onClick={() => {
              tapSound('done');
              actions.send(
                t('webAgent.ask.taskDone', { title: task.title }),
                task.leadId ? { leadId: task.leadId } : undefined,
              );
            }}
          >
            <IconCircleCheck size={16} />
          </ActionIcon>
        </Tooltip>
      </Group>
    </Group>
  );
}

function TasksBlock({
  block,
  actions,
}: {
  block: Extract<AssistantBlock, { type: 'tasks' }>;
  actions: AgentActions;
}) {
  const { t } = useT();
  return (
    <div className="vq-card">
      <Group justify="space-between" mb={4} wrap="nowrap">
        <Group gap={6}>
          <IconChecklist size={16} />
          <Text fw={700} size="sm">
            {block.title}
          </Text>
        </Group>
        <Badge variant="light" color="neutral">
          {block.tasks.length}
        </Badge>
      </Group>
      {block.tasks.length ? (
        <Stack gap={0}>
          {block.tasks.map((task) => (
            <TaskRow key={task.id} task={task} actions={actions} />
          ))}
        </Stack>
      ) : (
        <Text size="sm" c="dimmed">
          {t('webAgent.task.none')}
        </Text>
      )}
    </div>
  );
}

/* ---------- One-tap sheets (call / products / camera) ---------- */

function SheetCard({
  icon,
  title,
  subtitle,
  button,
  onClick,
  color,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  subtitle?: string | null;
  button: string;
  onClick: () => void;
  color?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="vq-card">
      <Group justify="space-between" wrap="nowrap" gap="sm">
        <Group gap={10} wrap="nowrap" style={{ minWidth: 0 }}>
          {icon}
          <Box style={{ minWidth: 0 }}>
            <Text fw={700} size="sm" truncate>
              {title}
            </Text>
            {subtitle ? (
              <Text size="xs" c="dimmed" lineClamp={2}>
                {subtitle}
              </Text>
            ) : null}
          </Box>
        </Group>
        <Button
          radius="xl"
          size="sm"
          color={color}
          onClick={onClick}
          style={{ flex: 'none' }}
        >
          {button}
        </Button>
      </Group>
      {children}
    </div>
  );
}

function ProductsBlock({
  block,
  actions,
}: {
  block: Extract<AssistantBlock, { type: 'products' }>;
  actions: AgentActions;
}) {
  const { t } = useT();
  const picked = block.products.filter((p) =>
    block.preselectedIds.includes(p.id),
  );
  const list = picked.length ? picked : block.products;
  return (
    <SheetCard
      icon={<IconBox size={22} />}
      title={t('webAgent.products.title', { name: block.lead.name })}
      subtitle={
        block.query
          ? t('webAgent.products.forQuery', { query: block.query })
          : null
      }
      button={t('webAgent.products.open')}
      onClick={() => actions.openProducts(block.lead, block.preselectedIds)}
    >
      {list.length ? (
        <ScrollArea type="auto" mt={10} offsetScrollbars>
          <Group gap={8} wrap="nowrap">
            {list.slice(0, 12).map((p) => (
              <Box key={p.id} w={92} style={{ flex: 'none' }}>
                <Box
                  style={{
                    width: 92,
                    height: 92,
                    borderRadius: 10,
                    overflow: 'hidden',
                    border: block.preselectedIds.includes(p.id)
                      ? '2px solid var(--color-action-primary)'
                      : '1px solid var(--color-border-default)',
                    background: 'var(--color-bg-subtle)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  {p.imageUrl ? (
                    <Image
                      src={p.imageUrl}
                      alt={p.name}
                      w={92}
                      h={92}
                      fit="cover"
                    />
                  ) : (
                    <IconBox size={26} color="var(--color-text-muted)" />
                  )}
                </Box>
                <Text size="xs" fw={600} lineClamp={2} mt={4}>
                  {p.name}
                </Text>
                {p.price ? (
                  <Text size="xs" c="dimmed">
                    {p.price}
                  </Text>
                ) : null}
              </Box>
            ))}
          </Group>
        </ScrollArea>
      ) : null}
    </SheetCard>
  );
}

/* ---------- Confirm ---------- */

function ConfirmBlock({
  block,
  actions,
}: {
  block: Extract<AssistantBlock, { type: 'confirm' }>;
  actions: AgentActions;
}) {
  const { t } = useT();
  const [state, setState] = useState<
    'open' | 'confirming' | 'cancelling' | 'confirmed' | 'cancelled' | 'failed'
  >(block.resolved ?? 'open');
  // The server marks the card once tapped (here, on the phone or in an earlier visit).
  useEffect(() => {
    if (block.resolved) setState(block.resolved);
  }, [block.resolved]);
  const run = async (confirm: boolean) => {
    // The member's own tap: the soft sound plays now (if their Sounds switch is on), not later.
    if (confirm) tapSound('commit');
    setState(confirm ? 'confirming' : 'cancelling');
    try {
      const res = confirm
        ? await AssistantService.confirmAction(block.actionId)
        : await AssistantService.cancelAction(block.actionId);
      setState(confirm ? 'confirmed' : 'cancelled');
      actions.appendMessages(res.messages ?? []);
      // A saved call outcome is a win.
      const ok = (res.messages ?? []).some((m) =>
        m.blocks.some((b) => b.type === 'done' && b.ok),
      );
      if (confirm && ok && block.tool === 'save_call_outcome') celebrate({ id: `action:${block.actionId}` });
    } catch (err) {
      setState('open');
      notifications.show({
        color: 'danger',
        title: t('webAgent.confirm.failed'),
        message: err instanceof Error ? err.message : String(err),
      });
    }
  };
  const done = state === 'confirmed' || state === 'cancelled' || state === 'failed';
  return (
    <div
      className="vq-card"
      style={{
        borderColor: done ? undefined : 'var(--color-status-warning-border)',
      }}
    >
      <Group gap={10} wrap="nowrap" align="flex-start">
        <IconShieldCheck
          size={20}
          color="var(--color-status-warning-fg)"
          style={{ flex: 'none', marginTop: 2 }}
        />
        <Box style={{ flex: 1 }}>
          <Text size="xs" c="dimmed" fw={600}>
            {t('webAgent.confirm.title')}
          </Text>
          <Text size="sm" fw={600}>
            {block.summary}
          </Text>
        </Box>
      </Group>
      <Group justify="flex-end" mt="sm" gap={8}>
        {done ? (
          <Badge
            color={state === 'confirmed' ? 'success' : state === 'failed' ? 'danger' : 'neutral'}
            variant="light"
            leftSection={
              state === 'confirmed' ? (
                <IconCheck size={12} />
              ) : (
                <IconX size={12} />
              )
            }
          >
            {state === 'confirmed'
              ? t('webAgent.confirm.confirmed')
              : state === 'failed'
                ? t('webAgent.confirm.failedBadge')
                : t('webAgent.confirm.cancelled')}
          </Badge>
        ) : (
          <>
            <Button
              variant="default"
              size="sm"
              loading={state === 'cancelling'}
              disabled={state === 'confirming'}
              onClick={() => void run(false)}
            >
              {t('webAgent.confirm.cancel')}
            </Button>
            <Button
              size="sm"
              color="primary"
              loading={state === 'confirming'}
              disabled={state === 'cancelling'}
              leftSection={<IconCheck size={16} />}
              onClick={() => void run(true)}
            >
              {t('webAgent.confirm.confirm')}
            </Button>
          </>
        )}
      </Group>
    </div>
  );
}

/* ---------- Directive ---------- */

/** Slim bar: leads worked on since the instruction / all its leads. Full = "All done". */
export function DirectiveProgressBar({
  progress,
  style,
}: {
  progress?: DirectiveProgress | null;
  style?: React.CSSProperties;
}) {
  const { t } = useT();
  if (!progress || progress.total <= 0) return null;
  const done = Math.min(progress.done, progress.total);
  const full = done >= progress.total;
  return (
    <Group gap={8} wrap="nowrap" style={style}>
      <Progress
        value={(done / progress.total) * 100}
        color="success"
        size={6}
        radius="xl"
        style={{ flex: 1, minWidth: 48 }}
        styles={{ root: { background: 'var(--color-bg-subtle)' } }}
        aria-label={t('webAgent.directive.progress', { done, total: progress.total })}
      />
      {full ? (
        <Group gap={3} wrap="nowrap" style={{ flex: 'none' }}>
          <IconCircleCheck size={14} color="var(--color-status-success-fg)" />
          <Text size="xs" fw={600} c="var(--color-status-success-fg)">
            {t('webAgent.directive.allDone')}
          </Text>
        </Group>
      ) : (
        <Text size="xs" c="dimmed" style={{ flex: 'none' }}>
          {t('webAgent.directive.progress', { done, total: progress.total })}
        </Text>
      )}
    </Group>
  );
}

export function DirectiveCard({
  id,
  text,
  fromName,
  createdAt,
  leadCount,
  voiceUrl,
  voiceSeconds,
  progress,
  isNew,
  children,
  onDone,
}: {
  id: string;
  text: string;
  fromName: string;
  createdAt: string;
  leadCount: number;
  voiceUrl?: string | null;
  voiceSeconds?: number | null;
  progress?: DirectiveProgress | null;
  isNew?: boolean;
  children?: React.ReactNode;
  onDone?: () => void;
}) {
  const { t, locale } = useT();
  const [done, setDone] = useState(false);
  const [saving, setSaving] = useState(false);
  const markDone = async () => {
    tapSound('done');
    setSaving(true);
    try {
      await AssistantService.directiveDone(id);
      setDone(true);
      celebrate({ id: `directive:${id}` });
      onDone?.();
    } catch (err) {
      notifications.show({
        color: 'danger',
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSaving(false);
    }
  };
  return (
    <div
      className={
        isNew
          ? 'vq-card vq-card--directive is-new'
          : 'vq-card vq-card--directive'
      }
    >
      <Group gap={10} wrap="nowrap" align="flex-start">
        <IconQuote
          size={22}
          color="var(--color-hud-violet)"
          style={{ flex: 'none' }}
        />
        <Box style={{ flex: 1, minWidth: 0 }}>
          <Group gap={6} justify="space-between" wrap="nowrap">
            <Text size="xs" fw={700} c="dimmed" tt="uppercase">
              {t('webAgent.directive.said', { name: fromName })}
            </Text>
            <Group gap={6} wrap="nowrap">
              {isNew ? (
                <Badge size="xs" color="accent" variant="filled">
                  {t('webAgent.directive.new')}
                </Badge>
              ) : null}
              <Text size="xs" c="dimmed">
                {timeAgo(createdAt, locale)}
              </Text>
            </Group>
          </Group>
          <Text size="md" fw={600} mt={4} style={{ whiteSpace: 'pre-wrap' }}>
            {text}
          </Text>
          {voiceUrl ? (
            <Box mt={8}>
              <VoicePlayer
                url={voiceUrl}
                seconds={voiceSeconds}
                seed={id}
                label={t('webAgent.voiceNote.of', { name: fromName })}
                onFirstPlay={() => void AssistantService.directiveSeen(id).catch(() => undefined)}
              />
            </Box>
          ) : null}
          {progress && progress.total > 0 ? (
            <DirectiveProgressBar progress={progress} style={{ marginTop: 8 }} />
          ) : leadCount ? (
            <Text size="xs" c="dimmed" mt={4}>
              {t('webAgent.directive.leadCount', { n: leadCount })}
            </Text>
          ) : null}
        </Box>
      </Group>
      {children}
      <Group justify="flex-end" mt={8}>
        {done ? (
          <Badge
            color="success"
            variant="light"
            leftSection={<IconCheck size={12} />}
          >
            {t('webAgent.directive.doneBadge')}
          </Badge>
        ) : (
          <Button
            size="compact-sm"
            variant="subtle"
            color="success"
            loading={saving}
            onClick={() => void markDone()}
          >
            {t('webAgent.directive.markDone')}
          </Button>
        )}
      </Group>
    </div>
  );
}

/* ---------- Renderer ---------- */

export function AssistantBlockView({
  block,
  actions,
  place,
}: {
  block: AssistantBlock;
  actions: AgentActions;
  place?: BlockPlace;
}) {
  const { t, locale } = useT();
  const router = useRouter();
  const queryClient = useQueryClient();
  if (isCompanionBlock(block)) {
    const leadOf = 'lead' in block && block.lead ? block.lead : null;
    const ctx: CompanionCtx = {
      surface: 'agent',
      onMessages: actions.appendMessages,
      dial: (lead) => {
        if (lead.phone) window.location.href = telHref(lead.phone);
        actions.openCall(lead);
      },
      // Rule cards for another intent land in the thread as a local message (no model turn).
      runIntent: leadOf
        ? (intent, extra) =>
            void runAssist({ leadId: leadOf.id, conversationId: leadOf.conversationId ?? undefined, intent, ...extra }, () => undefined)
              .then((res) =>
                actions.appendMessages([
                  { id: `assist-${Date.now()}`, role: 'assistant', text: res.note ?? '', blocks: res.cards, createdAt: new Date().toISOString() },
                ]),
              )
              .catch(() => undefined)
        : undefined,
      openProducts: (lead) => actions.openProducts(lead, []),
      okRateLine: okRateFrom([block], locale),
    };
    return <CompanionBlock block={block} ctx={ctx} />;
  }
  // Older thread blocks may lack `kind`; the briefing knows.
  const isQuestion = (id: string, kind?: string) =>
    kind === 'question' ||
    (!kind &&
      queryClient.getQueryData<Briefing>(ASSISTANT_KEYS.briefing)?.directives.some(
        (d) => d.id === id && d.kind === 'question',
      ));
  switch (block.type) {
    case 'directive':
      if (isQuestion(block.directive.id, block.directive.kind)) {
        return (
          <QuestionCard
            id={block.directive.id}
            text={block.directive.text}
            fromName={block.directive.fromName}
            createdAt={block.directive.createdAt}
            leads={place?.questionLeads}
            leadCount={block.directive.leadCount}
            voiceUrl={block.directive.voiceUrl}
            voiceSeconds={block.directive.voiceSeconds}
          />
        );
      }
      return (
        <DirectiveCard
          id={block.directive.id}
          text={block.directive.text}
          fromName={block.directive.fromName}
          createdAt={block.directive.createdAt}
          leadCount={block.directive.leadCount}
          voiceUrl={block.directive.voiceUrl}
          voiceSeconds={block.directive.voiceSeconds}
          progress={block.directive.progress}
        />
      );
    case 'leads':
      return <LeadsBlock block={block} actions={actions} directiveId={place?.directiveId} />;
    case 'lead':
      return <LeadFocusBlock block={block} actions={actions} />;
    case 'tasks':
      return <TasksBlock block={block} actions={actions} />;
    case 'call':
      return (
        <SheetCard
          icon={
            <IconPhoneCall size={22} color="var(--color-status-success-fg)" />
          }
          title={t('webAgent.call.cardTitle', { name: block.lead.displayName || block.lead.name })}
          subtitle={block.lead.phone}
          button={t('webAgent.call.open')}
          color="success"
          onClick={() => {
            // Dial first (rule 14): the tap dials, the wrap-up opens beside it.
            if (block.lead.phone) window.location.href = telHref(block.lead.phone);
            actions.openCall(block.lead, block.brief);
          }}
        />
      );
    case 'products':
      return <ProductsBlock block={block} actions={actions} />;
    case 'camera':
      return (
        <SheetCard
          icon={<IconCamera size={22} />}
          title={
            block.purpose === 'form'
              ? block.formName
                ? t('webAgent.camera.cardForm', { form: block.formName })
                : t('webAgent.camera.titleForm')
              : t('webAgent.camera.titlePhoto')
          }
          subtitle={block.hint}
          button={t('webAgent.camera.open')}
          onClick={() =>
            actions.openCamera({
              purpose: block.purpose,
              formId: block.formId,
              formName: block.formName,
              hint: block.hint,
            })
          }
        />
      );
    case 'form':
      return (
        <FormReviewCard
          formId={block.formId}
          formName={block.formName}
          fields={block.fields}
          values={block.values}
          missing={block.missing}
          submittedId={block.submittedId ?? null}
          onMessages={actions.appendMessages}
        />
      );
    case 'confirm':
      return <ConfirmBlock block={block} actions={actions} />;
    case 'done':
      return (
        <Badge
          size="lg"
          radius="xl"
          variant="light"
          color={block.ok ? 'success' : 'danger'}
          leftSection={
            block.ok ? <IconCircleCheck size={16} /> : <IconCircleX size={16} />
          }
          style={{
            textTransform: 'none',
            height: 'auto',
            minHeight: 30,
            whiteSpace: 'normal',
            paddingBlock: 4,
          }}
          className="vq-rise"
        >
          {block.text}
        </Badge>
      );
    case 'open':
      return (
        <Button
          variant="light"
          radius="xl"
          size="sm"
          w="fit-content"
          rightSection={<IconExternalLink size={14} />}
          onClick={() => router.push(openTargetHref(block.target, block.id))}
        >
          {block.label}
        </Button>
      );
    case 'chips':
      return (
        <ChipRow
          items={block.items}
          onPick={(text) => actions.send(text)}
          disabled={actions.busy}
        />
      );
    case 'whatsapp_connect':
      return <WhatsappConnectCard mode={block.mode} instanceId={block.instanceId} name={block.name} onSend={(text) => actions.send(text)} />;
    case 'edition':
      return <EditionMasthead block={block} />;
    case 'plan':
      return <PlanTimeline block={block} actions={actions} isToday={Boolean(place?.isToday)} />;
    case 'pulse':
      return (
        <PulseCard
          pulse={block.pulse}
          canDirect={actions.canDirect}
          onInsight={(text) => actions.send(text)}
          onNudge={actions.nudge}
        />
      );
    case 'recap':
      return <RecapCard block={block} actions={actions} />;
    case 'team':
      return <TeamBoard block={block} actions={actions} />;
    case 'autopilot':
      return <AutopilotCard planId={block.planId} summary={block.summary} items={block.items} actions={actions} />;
    case 'directiveRestate':
      return (
        <RestateCard
          directiveId={block.directiveId}
          restatement={{ text: block.text, plan: block.plan, asks: block.asks, answers: block.answers, model: null, at: '', by: block.by }}
          confirmed={block.confirmed}
          editable={block.editable}
          pendingAssign={block.pendingAssign ?? null}
          onFix={() => router.push('/dashboard/agent/instructions')}
          compact
        />
      );
    case 'directiveReport':
      return (
        <Box className="vq-card vq-card--directive">
          <Text size="sm" fw={700}>
            {block.title}
          </Text>
          {block.lines.map((l, i) => (
            <Text key={i} size="xs" c="dimmed">
              {l}
            </Text>
          ))}
          {block.perMember.length ? (
            <Group gap={6} mt={6} wrap="wrap">
              {block.perMember.slice(0, 8).map((m) => (
                <Badge key={`${m.userId}-${m.name}`} size="xs" variant="light" color={m.done ? 'success' : 'neutral'} tt="none">
                  {m.name} · {m.touched}/{m.total}
                </Badge>
              ))}
            </Group>
          ) : null}
          <UnstyledButton mt={6} onClick={() => router.push('/dashboard/agent/instructions')}>
            <Text size="xs" c="primary">
              {t('webAgent.instructions.title')}
            </Text>
          </UnstyledButton>
        </Box>
      );
    default:
      return (
        <Group gap={6}>
          <IconAlertTriangle size={14} />
          <Text size="xs" c="dimmed">
            {t('webAgent.common.unknownBlock')}
          </Text>
        </Group>
      );
  }
}

export function ChipRow({
  items,
  onPick,
  disabled,
}: {
  items: string[];
  onPick: (text: string) => void;
  disabled?: boolean;
}) {
  if (!items.length) return null;
  return (
    <Group gap={8}>
      {items.map((item, i) => (
        <UnstyledButton
          key={`${item}-${i}`}
          disabled={disabled}
          onClick={() => onPick(item)}
          className="vq-rise"
          style={{
            ['--vq-i' as string]: i,
            padding: '6px 12px',
            borderRadius: 999,
            border: '1px solid var(--color-action-primary-soft)',
            background: 'var(--color-action-primary-faint)',
            color: 'var(--color-action-primary)',
            fontSize: 13,
            fontWeight: 600,
            opacity: disabled ? 0.6 : undefined,
          }}
        >
          <Group gap={4} wrap="nowrap">
            {item}
            <IconArrowRight size={12} />
          </Group>
        </UnstyledButton>
      ))}
    </Group>
  );
}
