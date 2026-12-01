'use client';

import { Avatar, Badge, Box, Button, Checkbox, Group, Paper, Stack, Text } from '@mantine/core';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { useT, type AppKey } from '@/i18n/app';
import type { ConfigKey, MemberConfig, PageCatalogue, ResolvedAppConfig } from './types';

const KIND_LABEL: Record<string, AppKey> = {
  agent: 'webSettings.memberConfig.kind.agent',
  delegation: 'webSettings.memberConfig.kind.delegation',
  fms: 'webSettings.memberConfig.kind.fms',
  checklist: 'webSettings.memberConfig.kind.checklist',
  help_slip: 'webSettings.memberConfig.kind.help_slip',
};

/** Made-up card contents for the preview (names and numbers are samples). */
const SAMPLE_TASK: Record<string, { title: string; details: string; remarks: string; category?: string }> = {
  agent: { title: 'Reply to Rajesh about beige marble price', details: '', remarks: 'Asked for site visit on Saturday' },
  delegation: {
    title: 'Collect payment from Sharma Traders',
    details: '₹ balance for invoice 1182, call before 5 PM',
    remarks: 'Half paid on Monday',
    category: 'Accounts',
  },
  fms: { title: 'Block 8/2332 · Cutting', details: 'Step: Cutting · 9 × 6 ft · Gangsaw 2', remarks: 'Crack on one side' },
  checklist: { title: 'Daily: clean polishing line 1', details: 'Before 10 AM, photo after cleaning', remarks: '' },
  help_slip: { title: 'Need forklift at yard 2', details: 'Truck waiting for loading', remarks: '' },
};

function Chip({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'neutral' | 'warning' | 'danger' | 'primary' }) {
  return (
    <Badge size="xs" radius="sm" variant="light" color={tone} style={{ textTransform: 'none', fontWeight: 600 }}>
      {children}
    </Badge>
  );
}

/** Ticks for one list of parts; null on save = the default list. */
function PartTicks({
  parts,
  shown,
  disabled,
  onChange,
}: {
  parts: { id: string; label: string }[];
  shown: string[];
  disabled: boolean;
  onChange: (next: string[]) => void;
}) {
  const { t } = useT();
  return (
    // As many columns as the card has room for (the page column can be narrow).
    <Box style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: '8px 12px' }}>
      {parts.map((p) => (
        <Checkbox
          key={p.id}
          size="xs"
          label={t(`webSettings.memberConfig.cardPart.${p.id}` as AppKey)}
          checked={shown.includes(p.id)}
          disabled={disabled}
          onChange={(e) =>
            onChange(
              parts
                .map((x) => x.id)
                .filter((id) => (id === p.id ? e.currentTarget.checked : shown.includes(id))),
            )
          }
        />
      ))}
    </Box>
  );
}

/** The Inbox card as the member will see it, with sample data. */
function InboxCardPreview({ shown }: { shown: string[] }) {
  const { t } = useT();
  const on = (id: string) => shown.includes(id);
  const info = ['stage', 'leadType', 'quantity', 'timeline', 'city', 'channel', 'source', 'calls', 'visits'].some(on);
  const work = ['replyPending', 'task', 'followup', 'assignee'].some(on);
  return (
    <Paper withBorder radius="md" p="sm">
      <Group align="flex-start" wrap="nowrap" gap="sm">
        <Avatar radius="xl" size={40} color="primary" variant="light">
          R
        </Avatar>
        <Stack gap={4} style={{ flex: 1, minWidth: 0 }}>
          <Group justify="space-between" wrap="nowrap" gap={6}>
            <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
              <Text fw={700} size="sm" truncate>
                Rajesh Kumar
              </Text>
              {on('priority') && (
                <Box
                  w={8}
                  h={8}
                  style={{ borderRadius: '50%', background: 'var(--mantine-color-warning-6)', flexShrink: 0 }}
                />
              )}
            </Group>
            <Text size="xs" c="dimmed">
              9:15 am
            </Text>
          </Group>
          {on('phone') && (
            <Text size="xs" c="dimmed">
              +91 98290 12345
            </Text>
          )}
          {info && (
            <Group gap={4}>
              {on('stage') && <Chip>⚑ Requirement Collected</Chip>}
              {on('leadType') && <Chip tone="primary">Builder / Project</Chip>}
              {on('quantity') && <Chip>2000–3000 sq.ft</Chip>}
              {on('timeline') && <Chip>within a month</Chip>}
              {on('city') && <Chip>Vellore</Chip>}
              {on('channel') && <Chip>Double Tick</Chip>}
              {on('source') && <Chip>Messenger</Chip>}
              {on('calls') && <Chip>📞 0↓ 2↑</Chip>}
              {on('visits') && <Chip>{t('mobileInbox.oneVisit')}</Chip>}
            </Group>
          )}
          {work && (
            <Group gap={4}>
              {on('replyPending') && <Chip tone="warning">● {t('mobileInbox.replyWaiting', { age: '1 h' })}</Chip>}
              {on('task') && <Chip tone="danger">● {t('mobileInbox.taskOverdueFor', { age: '1 d' })}</Chip>}
              {on('followup') && <Chip>{t('mobileInbox.followupOn', { date: '13 Jan' })}</Chip>}
              {on('assignee') && <Chip>👤 Priyanka</Chip>}
            </Group>
          )}
          {on('lastMessage') && (
            <Text size="sm" c="dimmed" truncate>
              Do you have a branch in Hosur?
            </Text>
          )}
          {on('tags') && (
            <Group gap={4}>
              <Chip tone="primary">Italian Marble</Chip>
              <Chip tone="primary">Follow Up</Chip>
            </Group>
          )}
        </Stack>
      </Group>
    </Paper>
  );
}

/** A Tasks card of this kind as the member will see it, with sample data. */
function TaskCardPreview({ kind, shown }: { kind: string; shown: string[] }) {
  const { t } = useT();
  const on = (id: string) => shown.includes(id);
  const sample = SAMPLE_TASK[kind] ?? SAMPLE_TASK.delegation;
  const lead = kind === 'agent';
  const facts = lead && ['leadType', 'quantity', 'timeline', 'calls', 'tags'].some(on);
  const top = on('priority') || (lead && (on('source') || on('channel'))) || (!!sample.category && on('category'));
  return (
    <Paper withBorder radius="md" p="sm">
      <Stack gap={6}>
        <Group justify="space-between" wrap="nowrap" gap={6}>
          <Group gap={4}>
            {on('priority') && <Chip tone="warning">HIGH</Chip>}
            {lead && on('source') && <Chip tone="primary">IndiaMART</Chip>}
            {sample.category && on('category') && <Chip>{sample.category}</Chip>}
            {lead && on('channel') && <Chip>WhatsApp · No. 2</Chip>}
            {!top && <span />}
          </Group>
          <Text size="xs" fw={800} c="danger">
            3h late
          </Text>
        </Group>
        <Text fw={700} size="sm">
          {sample.title}
        </Text>
        {lead && on('phone') && (
          <Text size="xs" c="dimmed">
            Rajesh Kumar · +91 98290 12345
          </Text>
        )}
        {facts && (
          <Group gap={4}>
            {on('leadType') && <Chip>Builder</Chip>}
            {on('quantity') && <Chip>2000 sq.ft</Chip>}
            {on('timeline') && <Chip>within a month</Chip>}
            {on('calls') && <Chip>📞 3 · 2 connected</Chip>}
            {on('tags') && <Chip tone="primary">Italian Marble</Chip>}
          </Group>
        )}
        {lead && on('brief') && (
          <Box p={8} style={{ borderRadius: 8, background: 'var(--color-bg-subtle, var(--mantine-color-gray-0))' }}>
            <Text size="xs">
              <b>{t('webSettings.memberConfig.cardSample.customerSaid')}</b> Send rates for beige marble
            </Text>
            <Text size="xs" fw={600}>
              <b>{t('webSettings.memberConfig.cardSample.doThis')}</b> Share 3 options with price
            </Text>
          </Box>
        )}
        {on('details') && sample.details && (
          <Text size="xs">{sample.details}</Text>
        )}
        {on('remarks') && sample.remarks && (
          <Text size="xs" c="dimmed">
            {t('webSettings.memberConfig.cardSample.remarks', { text: sample.remarks })}
          </Text>
        )}
        {on('doneNote') && (
          <Text size="xs" c="success">
            ✓ {t('webSettings.memberConfig.cardSample.doneNote')}
          </Text>
        )}
        {on('assignee') && (
          <Text size="xs" c="dimmed">
            👤 Priyanka
          </Text>
        )}
        {lead && on('closesHint') && (
          <Text size="xs" c="dimmed" fs="italic">
            {t('webSettings.memberConfig.cardSample.closesHint')}
          </Text>
        )}
        <Group gap={6}>
          <Button size="compact-xs" variant="light" tabIndex={-1}>
            {lead ? t('webSettings.memberConfig.cardSample.openChat') : t('app.open')}
          </Button>
        </Group>
      </Stack>
    </Paper>
  );
}

/** What the draft shows on each card (draft first, then the saved setup, then defaults). */
function cardShown(config: MemberConfig, resolved: ResolvedAppConfig | undefined, catalogue: PageCatalogue) {
  const fields = catalogue.taskCardFields ?? [];
  const inboxFields = catalogue.inboxCardFields ?? [];
  const inboxDefault = inboxFields.filter((f) => f.default).map((f) => f.id);
  const partsFor = (kind: string) => fields.filter((f) => f.kinds.includes(kind));
  return {
    fields,
    inboxFields,
    inboxDefault,
    partsFor,
    inbox: config.inboxCard ?? resolved?.inboxCard ?? inboxDefault,
    task: (kind: string) => {
      const all = partsFor(kind).map((f) => f.id);
      // null on a kind in the draft = back to every part.
      if (config.tasksCard && kind in config.tasksCard) return config.tasksCard[kind] ?? all;
      return resolved?.tasksCard?.[kind] ?? all;
    },
  };
}

export type CardView = 'inbox' | 'tasks';

/**
 * Shared between the form and the page's right panel: which preview the panel
 * shows and which task kind is being edited. Without a provider the form keeps
 * its own kind and shows the previews inline.
 */
const CardPreviewContext = createContext<{
  view: CardView;
  setView: (v: CardView) => void;
  kind: string | null;
  setKind: (k: string) => void;
} | null>(null);

export function CardPreviewProvider({ children }: { children: ReactNode }) {
  const [view, setView] = useState<CardView>('inbox');
  const [kind, setKind] = useState<string | null>(null);
  return (
    <CardPreviewContext.Provider value={{ view, setView, kind, setKind }}>{children}</CardPreviewContext.Provider>
  );
}

export function useCardPreview() {
  return useContext(CardPreviewContext);
}

/**
 * The page's right panel body. On the Cards tab: the Inbox or Tasks card being
 * edited, live from the draft (ticking a box switches to its card). Elsewhere:
 * the phone preview.
 */
export function CardPreviewSide({
  mode,
  config,
  resolved,
  catalogue,
  phone,
}: {
  mode: 'phone' | 'cards';
  config: MemberConfig;
  resolved?: ResolvedAppConfig;
  catalogue?: PageCatalogue;
  phone: ReactNode;
}) {
  const { t } = useT();
  const ctx = useCardPreview();
  const pages = [...(config.drawer ?? resolved?.drawer ?? []), ...(config.tabs ?? resolved?.tabs ?? [])];
  const kinds = config.tasksKinds ?? resolved?.tasks.kinds ?? [];
  const hasInbox = pages.includes('inbox') && !!catalogue?.inboxCardFields?.length;
  const hasTasks = pages.includes('tasks') && kinds.length > 0 && !!catalogue?.taskCardFields?.length;
  if (mode === 'phone' || !ctx || !catalogue || (!hasInbox && !hasTasks)) return <>{phone}</>;
  const view: 'inbox' | 'tasks' = (ctx.view === 'tasks' && hasTasks) || !hasInbox ? 'tasks' : 'inbox';
  const shown = cardShown(config, resolved, catalogue);
  const kind = ctx.kind && kinds.includes(ctx.kind) ? ctx.kind : kinds[0];
  return (
    <Stack gap="sm">
      {hasInbox && hasTasks ? (
        <Group gap={6} wrap="wrap">
          {(['inbox', 'tasks'] as const).map((v) => (
            <Button
              key={v}
              size="compact-sm"
              radius="xl"
              variant={view === v ? 'filled' : 'light'}
              onClick={() => ctx.setView(v)}
            >
              {t(v === 'inbox' ? 'webSettings.memberConfig.inboxCardTitle' : 'webSettings.memberConfig.tasksCardTitle')}
            </Button>
          ))}
        </Group>
      ) : null}
      {view === 'tasks' && kinds.length > 1 ? (
        <Group gap={6} wrap="wrap">
          {kinds.map((k) => (
            <Button
              key={k}
              size="compact-xs"
              radius="xl"
              variant={k === kind ? 'outline' : 'subtle'}
              onClick={() => ctx.setKind(k)}
            >
              {t(KIND_LABEL[k])}
            </Button>
          ))}
        </Group>
      ) : null}
      <Text size="xs" tt="uppercase" fw={700} c="dimmed">
        {t('webSettings.memberConfig.cardPreview')}
      </Text>
      {view === 'inbox' ? (
        <InboxCardPreview shown={shown.inbox} />
      ) : (
        <TaskCardPreview kind={kind} shown={shown.task(kind)} />
      )}
      <Text size="xs" c="dimmed">
        {t('webSettings.memberConfig.cardPreviewHint')}
      </Text>
    </Stack>
  );
}

/**
 * What the member's Inbox and Tasks cards show (phone and web), with a live
 * preview of each card as the boxes are ticked.
 */
export function CardPartsSection({
  config,
  resolved,
  catalogue,
  hasInbox,
  hasTasks,
  disabled,
  onChange,
  mark,
  card,
}: {
  config: MemberConfig;
  resolved: ResolvedAppConfig;
  catalogue: PageCatalogue;
  hasInbox: boolean;
  hasTasks: boolean;
  disabled: boolean;
  onChange: (patch: Partial<MemberConfig>) => void;
  mark: (...keys: ConfigKey[]) => ReactNode;
  card: (title: string, description: string, body: ReactNode) => ReactNode;
}) {
  const { t } = useT();
  const ctx = useCardPreview();
  const kinds = config.tasksKinds ?? resolved.tasks.kinds;
  const { fields, inboxFields, inboxDefault, partsFor, inbox: inboxShown, task: taskShown } = cardShown(
    config,
    resolved,
    catalogue,
  );
  const setInbox = (next: string[]) => {
    ctx?.setView('inbox');
    const same = next.length === inboxDefault.length && next.every((x) => inboxDefault.includes(x));
    onChange({ inboxCard: same ? null : next });
  };
  const setTask = (kind: string, next: string[]) => {
    ctx?.setView('tasks');
    const all = partsFor(kind).map((f) => f.id);
    // Saves change only the kinds sent, so "every part" is sent as null.
    const map = { ...(config.tasksCard ?? {}) };
    map[kind] = all.every((x) => next.includes(x)) ? null : next;
    onChange({ tasksCard: map });
  };

  return (
    <>
      {hasInbox && inboxFields.length > 0
        ? card(
            t('webSettings.memberConfig.inboxCardTitle'),
            t('webSettings.memberConfig.inboxCardHelp'),
            <Box>
              <Group justify="space-between" mb={6}>
                <Group gap="xs">
                  <Text size="sm" fw={600}>
                    {t('webSettings.memberConfig.key.inboxCard')}
                  </Text>
                  {mark('inboxCard')}
                </Group>
                <Group gap={4}>
                  <Button size="compact-xs" variant="subtle" disabled={disabled} onClick={() => setInbox([])}>
                    {t('webSettings.memberConfig.cardNameOnly')}
                  </Button>
                  <Button
                    size="compact-xs"
                    variant="subtle"
                    disabled={disabled || config.inboxCard === null}
                    onClick={() => onChange({ inboxCard: null })}
                  >
                    {t('webSettings.memberConfig.cardDefault')}
                  </Button>
                </Group>
              </Group>
              <Group align="flex-start" gap="lg" wrap="wrap">
                <Box style={{ flex: '1 1 320px', minWidth: 0 }}>
                  <PartTicks parts={inboxFields} shown={inboxShown} disabled={disabled} onChange={setInbox} />
                </Box>
                <Box
                  className={ctx ? 'vq-card-inline-preview' : undefined}
                  style={{ flex: '0 1 340px', minWidth: 260, maxWidth: 420 }}
                >
                  <Text size="xs" tt="uppercase" fw={700} c="dimmed" mb={4}>
                    {t('webSettings.memberConfig.cardPreview')}
                  </Text>
                  <InboxCardPreview shown={inboxShown} />
                </Box>
              </Group>
            </Box>,
          )
        : null}
      {hasTasks && kinds.length > 0 && fields.length > 0 ? (
        <TasksCardBody
          kinds={kinds}
          partsFor={partsFor}
          shown={taskShown}
          disabled={disabled}
          onSet={setTask}
          onReset={() => onChange({ tasksCard: null })}
          resetDisabled={config.tasksCard === null}
          mark={mark}
          card={card}
        />
      ) : null}
    </>
  );
}

function TasksCardBody({
  kinds,
  partsFor,
  shown,
  disabled,
  onSet,
  onReset,
  resetDisabled,
  mark,
  card,
}: {
  kinds: string[];
  partsFor: (kind: string) => { id: string; label: string }[];
  shown: (kind: string) => string[];
  disabled: boolean;
  onSet: (kind: string, next: string[]) => void;
  onReset: () => void;
  resetDisabled: boolean;
  mark: (...keys: ConfigKey[]) => ReactNode;
  card: (title: string, description: string, body: ReactNode) => ReactNode;
}) {
  const { t } = useT();
  const ctx = useCardPreview();
  const [ownKind, setOwnKind] = useKind(kinds);
  const kind = ctx?.kind && kinds.includes(ctx.kind) ? ctx.kind : ctx ? kinds[0] : ownKind;
  const setKind = (k: string) => {
    if (ctx) {
      ctx.setKind(k);
      ctx.setView('tasks');
    } else setOwnKind(k);
  };
  return card(
    t('webSettings.memberConfig.tasksCardTitle'),
    t('webSettings.memberConfig.tasksCardHelp'),
    <Box>
      <Group justify="space-between" mb={6} wrap="wrap">
        <Group gap="xs">
          {kinds.length > 1 ? (
            // Wraps on a narrow column (a segmented bar would overflow with 5 kinds).
            <Group gap={6} wrap="wrap">
              {kinds.map((k) => (
                <Button
                  key={k}
                  size="compact-xs"
                  radius="xl"
                  variant={k === kind ? 'filled' : 'light'}
                  onClick={() => setKind(k)}
                >
                  {t(KIND_LABEL[k])}
                </Button>
              ))}
            </Group>
          ) : (
            <Text size="sm" fw={600}>
              {t(KIND_LABEL[kind])}
            </Text>
          )}
          {mark('tasksCard')}
        </Group>
        <Group gap={4}>
          <Button size="compact-xs" variant="subtle" disabled={disabled} onClick={() => onSet(kind, [])}>
            {t('webSettings.memberConfig.cardTitleOnly')}
          </Button>
          <Button size="compact-xs" variant="subtle" disabled={disabled || resetDisabled} onClick={onReset}>
            {t('webSettings.memberConfig.cardDefault')}
          </Button>
        </Group>
      </Group>
      <Group align="flex-start" gap="lg" wrap="wrap">
        <Box style={{ flex: '1 1 320px', minWidth: 0 }}>
          <PartTicks parts={partsFor(kind)} shown={shown(kind)} disabled={disabled} onChange={(next) => onSet(kind, next)} />
        </Box>
        <Box
          className={ctx ? 'vq-card-inline-preview' : undefined}
          style={{ flex: '0 1 340px', minWidth: 260, maxWidth: 420 }}
        >
          <Text size="xs" tt="uppercase" fw={700} c="dimmed" mb={4}>
            {t('webSettings.memberConfig.cardPreview')}
          </Text>
          <TaskCardPreview kind={kind} shown={shown(kind)} />
        </Box>
      </Group>
    </Box>,
  );
}

/** The kind tab being edited; falls back to the first kind when theirs change. */
function useKind(kinds: string[]): [string, (k: string) => void] {
  const [kind, setKind] = useState(kinds[0]);
  return [kinds.includes(kind) ? kind : kinds[0], setKind];
}
