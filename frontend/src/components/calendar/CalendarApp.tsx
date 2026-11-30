'use client';

/**
 * The AI calendar (docs/calendar/spec.md): Day / Week / Month / Agenda over everything scheduled in
 * the org (GET /calendar/view), people + type filters, colour by person or type, a mini month, an
 * item popover (open, done, reschedule), drag to move, keyboard shortcuts, the AI agenda line at
 * the top (GET /calendar/day) and "Ask Veda" prompts. Fits a 1280x680 desktop window and a phone.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import dayjs, { type Dayjs } from 'dayjs';
import { useRouter } from 'next/navigation';
import {
  ActionIcon,
  Badge,
  Button,
  Checkbox,
  Drawer,
  Group,
  Kbd,
  Loader,
  Menu,
  Modal,
  SegmentedControl,
  Stack,
  Text,
  Tooltip,
  UnstyledButton,
} from '@mantine/core';
import { Calendar as MiniMonth } from '@mantine/dates';
import { useElementSize } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import {
  IconAdjustmentsHorizontal,
  IconAlertTriangle,
  IconChevronLeft,
  IconChevronRight,
  IconKeyboard,
  IconRefresh,
  IconSparkles,
} from '@tabler/icons-react';
import { useT, type AppKey } from '@/i18n/app';
import { EMPLOYEE_OPEN_EVENT, emitDesktop } from '@/components/desktop/employees/employeesBus';
import type { CalendarItem, CalendarItemType, CalendarMode, CalendarPerson, CalendarWarning, ColourBy } from './calendarTypes';
import { TYPE_GROUPS } from './calendarTypes';
import { dayKey, personKeyOf, personSeries, seriesVar, stepAnchor, viewRange } from './calendarUtils';
import { itemTitle, timeFmt, typeLabel } from './calendarLabels';
import { useCalendarActions, useCalendarDay, useCalendarView } from './useCalendarData';
import { TimeGrid } from './TimeGrid';
import { MonthGrid } from './MonthGrid';
import { AgendaList } from './AgendaList';
import { ItemPopover } from './ItemPopover';
import { GroupPopover } from './GroupPopover';
import classes from './calendar.module.css';

// v2: the default People filter became "Me + my AI" (Everyone is one click away).
const PREFS_KEY = 'vq.calendar.prefs.v2';
const AI_EMPLOYEES_HREF = '/dashboard/settings/organization/ai-employees';
type Quick = 'mine' | 'all' | 'me' | 'myai';

interface Prefs {
  mode: CalendarMode | null;
  colourBy: ColourBy;
  quick: Quick;
  hiddenTypes: CalendarItemType[];
  hiddenPeople: string[];
}

function loadPrefs(): Prefs {
  const base: Prefs = { mode: null, colourBy: 'person', quick: 'mine', hiddenTypes: [], hiddenPeople: [] };
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    return raw ? { ...base, ...(JSON.parse(raw) as Partial<Prefs>) } : base;
  } catch {
    return base;
  }
}

function savePrefs(p: Prefs) {
  try {
    window.localStorage.setItem(PREFS_KEY, JSON.stringify(p));
  } catch {
    /* private window: preferences are not kept */
  }
}

export function CalendarApp() {
  const { t, locale } = useT();
  const router = useRouter();
  const { ref: rootRef, width } = useElementSize<HTMLDivElement>();
  const measured = width > 0;
  const phone = measured && width < 600;
  const wide = measured && width >= 900;

  // Saved choices load after mount: the server render has no localStorage.
  const [prefs, setPrefs] = useState<Prefs>(loadPrefsSafe);
  useEffect(() => setPrefs(loadPrefs()), []);
  const [anchor, setAnchor] = useState<Dayjs>(() => dayjs().startOf('day'));
  const [open, setOpen] = useState<{ item: CalendarItem; rect: DOMRect } | null>(null);
  const [list, setList] = useState<{ title: string; subtitle: string; items: CalendarItem[]; rect: DOMRect } | null>(null);
  const openList = useCallback((title: string, subtitle: string, listItems: CalendarItem[], rect: DOMRect) => {
    setOpen(null);
    setList({ title, subtitle, items: listItems, rect });
  }, []);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [keysOpen, setKeysOpen] = useState(false);
  const mode: CalendarMode = prefs.mode ?? (phone ? 'agenda' : 'week');

  const update = useCallback((patch: Partial<Prefs>) => {
    setPrefs((p) => {
      const next = { ...p, ...patch };
      savePrefs(next);
      return next;
    });
  }, []);

  const { days, from, to } = useMemo(() => viewRange(mode, anchor, phone), [mode, anchor, phone]);
  const view = useCalendarView(from, to);
  const today = dayKey(dayjs());
  const dayQ = useCalendarDay(today);
  const { move, done } = useCalendarActions();

  const data = view.data;
  const viewerId = data?.viewer.userId ?? '';
  const myAi = useMemo(() => new Set((data?.people ?? []).filter((p) => p.mine).map((p) => p.id)), [data?.people]);
  const hiddenTypes = useMemo(() => new Set(prefs.hiddenTypes), [prefs.hiddenTypes]);
  const hiddenPeople = useMemo(() => new Set(prefs.hiddenPeople), [prefs.hiddenPeople]);

  const isShown = useCallback(
    (it: CalendarItem) => {
      if (hiddenTypes.has(it.type)) return false;
      const pk = personKeyOf(it, viewerId);
      if (prefs.quick === 'me') return pk === `member:${viewerId}`;
      if (prefs.quick === 'mine') return pk === `member:${viewerId}` || (it.owner.kind === 'ai' && !!it.owner.id && myAi.has(it.owner.id));
      if (prefs.quick === 'myai') return it.owner.kind === 'ai' && !!it.owner.id && myAi.has(it.owner.id);
      return !hiddenPeople.has(pk);
    },
    [hiddenTypes, hiddenPeople, prefs.quick, viewerId, myAi],
  );
  const items = useMemo(() => (data?.items ?? []).filter(isShown), [data?.items, isShown]);
  const warnings = useMemo(() => {
    const shownKeys = new Set(items.map((i) => i.key));
    return (data?.warnings ?? []).filter((w) => w.itemKeys.some((k) => shownKeys.has(k)));
  }, [data?.warnings, items]);

  /* ---------- actions ---------- */

  const doMove = useCallback(
    (item: CalendarItem, startAt: string) => {
      const before = item.startAt;
      move.mutate(
        { key: item.key, startAt },
        {
          onSuccess: () => {
            setOpen(null);
            const id = `cal-move-${item.key}`;
            notifications.show({
              id,
              color: 'success',
              message: (
                <Group gap="xs" wrap="nowrap">
                  <Text size="sm">
                    {t('webCalendar.moved', {
                      title: itemTitle(t, item),
                      when: `${new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(startAt))} ${timeFmt(locale, startAt)}`,
                    })}
                  </Text>
                  <Button
                    size="compact-xs"
                    variant="subtle"
                    onClick={() => {
                      notifications.hide(id);
                      move.mutate({ key: item.key, startAt: before });
                    }}
                  >
                    {t('webCalendar.undo')}
                  </Button>
                </Group>
              ),
            });
          },
          onError: (e) => notifications.show({ color: 'danger', message: (e as Error).message || t('webCalendar.moveFailed') }),
        },
      );
    },
    [move, t, locale],
  );

  const doDone = useCallback(
    (item: CalendarItem) => {
      done.mutate(item.key, {
        onSuccess: () => {
          setOpen(null);
          notifications.show({ color: 'success', message: t('webCalendar.doneToast', { title: itemTitle(t, item) }) });
        },
        onError: (e) => notifications.show({ color: 'danger', message: (e as Error).message || t('webCalendar.doneFailed') }),
      });
    },
    [done, t],
  );

  const openLink = useCallback(
    (item: CalendarItem) => {
      setOpen(null);
      if (item.leadId) return router.push(`/dashboard/leads/${item.leadId}`);
      if (item.link) return router.push(item.link);
      if (item.owner.kind === 'ai' && item.owner.id) {
        if (data?.viewer.orgWide) return router.push(AI_EMPLOYEES_HREF);
        emitDesktop(EMPLOYEE_OPEN_EVENT, { employeeId: item.owner.id });
      }
    },
    [router, data?.viewer.orgWide],
  );

  const askVeda = useCallback((ask: 'planDay' | 'freeSlot' | 'tomorrow') => router.push(`/dashboard/agent?ask=calendar.${ask}`), [router]);

  const setMode = useCallback((m: CalendarMode) => update({ mode: m }), [update]);
  const goToday = useCallback(() => setAnchor(dayjs().startOf('day')), []);
  const step = useCallback((dir: 1 | -1) => setAnchor((a) => stepAnchor(mode, a, dir, phone)), [mode, phone]);
  const pickDay = useCallback(
    (d: Dayjs) => {
      setAnchor(d.startOf('day'));
      setMode('day');
    },
    [setMode],
  );

  /* ---------- keyboard: t, d / w / m / a, arrows or j / k, ? ---------- */

  const rootEl = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const active = document.activeElement as HTMLElement | null;
      const inside = !!active && !!rootEl.current?.contains(active);
      // Only when the calendar has focus (or nothing else does), never while typing.
      if (!inside && active && active !== document.body) return;
      if (active && (active.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName))) return;
      const k = e.key;
      const map: Record<string, () => void> = {
        t: goToday,
        d: () => setMode('day'),
        w: () => setMode('week'),
        m: () => setMode('month'),
        a: () => setMode('agenda'),
        ArrowLeft: () => step(-1),
        ArrowRight: () => step(1),
        j: () => step(1),
        k: () => step(-1),
        n: () => step(1),
        p: () => step(-1),
        '?': () => setKeysOpen((v) => !v),
      };
      const fn = map[k] ?? map[k.toLowerCase()];
      if (!fn) return;
      e.preventDefault();
      fn();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [goToday, setMode, step]);

  /* ---------- title ---------- */

  const title = useMemo(() => {
    const f = (d: Dayjs, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale, o).format(d.toDate());
    if (mode === 'month') return f(anchor, { month: 'long', year: 'numeric' });
    if (mode === 'day') return f(anchor, { weekday: phone ? 'short' : 'long', day: 'numeric', month: 'long', year: 'numeric' });
    const a = days[0];
    const b = days[days.length - 1];
    return a.month() === b.month()
      ? `${f(a, { day: 'numeric' })} – ${f(b, { day: 'numeric', month: 'long', year: 'numeric' })}`
      : `${f(a, { day: 'numeric', month: 'short' })} – ${f(b, { day: 'numeric', month: 'short', year: 'numeric' })}`;
  }, [mode, anchor, days, locale, phone]);

  /* ---------- AI agenda line ---------- */

  const agendaLine = useMemo(() => {
    const d = dayQ.data;
    if (!d) return null;
    const parts: string[] = [];
    const counts = Object.entries(d.counts)
      .filter(([type]) => type !== 'veda')
      .sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))
      .slice(0, 3)
      .map(([type, n]) => t('webCalendar.ai.count', { label: typeLabel(t, type as CalendarItemType), n: n ?? 0 }));
    if (!d.total) parts.push(t('webCalendar.ai.nothingToday'));
    else parts.push(`${t('webCalendar.ai.todayTotal', { n: d.open })}${counts.length ? ` (${counts.join(', ')})` : ''}`);
    if (d.overdue) parts.push(t('webCalendar.ai.overdue', { n: d.overdue }));
    if (d.next) parts.push(t('webCalendar.ai.next', { time: timeFmt(locale, d.next.startAt), title: itemTitle(t, d.next) }));
    const slot = d.freeSlots[0];
    if (slot) parts.push(t('webCalendar.ai.free', { from: timeFmt(locale, slot.startAt), to: timeFmt(locale, slot.endAt) }));
    const aiToday = (data?.items ?? []).filter((i) => i.owner.kind === 'ai' && i.owner.id && myAi.has(i.owner.id) && dayKey(i.startAt) === today).length;
    if (aiToday) parts.push(t('webCalendar.ai.aiRuns', { n: aiToday }));
    return parts;
  }, [dayQ.data, data?.items, myAi, today, t, locale]);

  /* ---------- filters panel ---------- */

  const people = data?.people ?? [];
  const filters = (
    <Stack gap="md">
      <div>
        <MiniMonth
          size="xs"
          date={anchor.toDate()}
          onDateChange={(d) => setAnchor(dayjs(d).startOf('day'))}
          onNextMonth={(d) => setAnchor(dayjs(d).startOf('day'))}
          onPreviousMonth={(d) => setAnchor(dayjs(d).startOf('day'))}
          highlightToday
          firstDayOfWeek={1}
          getDayProps={(date) => ({
            selected: dayKey(date) === dayKey(anchor),
            onClick: () => {
              setAnchor(dayjs(date).startOf('day'));
              setFiltersOpen(false);
            },
          })}
        />
      </div>
      <div>
        <div className={classes.sectionLabel}>{t('webCalendar.people')}</div>
        <SegmentedControl
          size="xs"
          fullWidth
          value={prefs.quick}
          onChange={(v) => update({ quick: v as Quick })}
          classNames={{ label: classes.quickLabel }}
          data={[
            { value: 'mine', label: t('webCalendar.quick.mine') },
            { value: 'all', label: t('webCalendar.quick.all') },
            { value: 'me', label: t('webCalendar.quick.me') },
            { value: 'myai', label: t('webCalendar.quick.myAi') },
          ]}
        />
        <Stack gap={0} mt={6}>
          {people.map((p) => (
            <PersonRow
              key={`${p.kind}:${p.id}`}
              p={p}
              on={
                prefs.quick === 'all'
                  ? !hiddenPeople.has(`${p.kind}:${p.id}`)
                  : prefs.quick === 'me'
                    ? p.me
                    : prefs.quick === 'mine'
                      ? p.me || (p.kind === 'ai' && p.mine)
                      : p.kind === 'ai' && p.mine
              }
              t={t}
              onToggle={() => {
                const k = `${p.kind}:${p.id}`;
                const next = new Set(hiddenPeople);
                if (next.has(k)) next.delete(k);
                else next.add(k);
                update({ quick: 'all', hiddenPeople: [...next] });
              }}
              onOnly={() =>
                update({
                  quick: 'all',
                  hiddenPeople: people.filter((o) => o !== p).map((o) => `${o.kind}:${o.id}`).concat('none'),
                })
              }
            />
          ))}
          {!people.length && view.isLoading && <Loader size="xs" mt={4} />}
        </Stack>
      </div>
      <div>
        <div className={classes.sectionLabel}>{t('webCalendar.types')}</div>
        {TYPE_GROUPS.map((g) => (
          <Stack key={g.key} gap={4} mb={8}>
            <Text size="xs" c="dimmed" fw={600}>
              {t(`webCalendar.group.${g.key}` as AppKey)}
            </Text>
            {g.types.map((type) => (
              <Checkbox
                key={type}
                size="xs"
                label={typeLabel(t, type)}
                checked={!hiddenTypes.has(type)}
                onChange={() => {
                  const next = new Set(hiddenTypes);
                  if (next.has(type)) next.delete(type);
                  else next.add(type);
                  update({ hiddenTypes: [...next] });
                }}
              />
            ))}
          </Stack>
        ))}
      </div>
      <div>
        <div className={classes.sectionLabel}>{t('webCalendar.colourBy')}</div>
        <SegmentedControl
          size="xs"
          fullWidth
          value={prefs.colourBy}
          onChange={(v) => update({ colourBy: v as ColourBy })}
          data={[
            { value: 'person', label: t('webCalendar.colour.person') },
            { value: 'type', label: t('webCalendar.colour.type') },
          ]}
        />
      </div>
    </Stack>
  );

  const setRoot = useCallback(
    (el: HTMLDivElement | null) => {
      rootEl.current = el;
      rootRef(el);
    },
    [rootRef],
  );

  return (
    <div ref={setRoot} className={classes.root} tabIndex={-1} aria-label={t('webCalendar.title')}>
      {/* ---------- toolbar ---------- */}
      <div className={classes.toolbar}>
        <Button size="xs" variant="default" onClick={goToday} title={t('webCalendar.key.today')}>
          {t('webCalendar.today')}
        </Button>
        <Group gap={2} wrap="nowrap">
          <ActionIcon variant="subtle" color="neutral" onClick={() => step(-1)} aria-label={t('webCalendar.prev')}>
            <IconChevronLeft size={18} />
          </ActionIcon>
          <ActionIcon variant="subtle" color="neutral" onClick={() => step(1)} aria-label={t('webCalendar.next')}>
            <IconChevronRight size={18} />
          </ActionIcon>
        </Group>
        <div className={classes.toolbarTitle} aria-live="polite">
          {title}
        </div>
        {view.isFetching && <Loader size="xs" aria-label={t('webCalendar.loading')} />}
        <SegmentedControl
          size="xs"
          value={mode}
          onChange={(v) => setMode(v as CalendarMode)}
          data={(['day', 'week', 'month', 'agenda'] as const).map((m) => ({
            value: m,
            label: phone ? t(`webCalendar.modeShort.${m}` as AppKey) : t(`webCalendar.mode.${m}` as AppKey),
          }))}
        />
        <Menu position="bottom-end" withinPortal>
          <Menu.Target>
            <Button size="xs" variant="light" leftSection={<IconSparkles size={14} />}>
              {t('webCalendar.askVeda')}
            </Button>
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Item onClick={() => askVeda('planDay')}>{t('webCalendar.ask.planDayLabel')}</Menu.Item>
            <Menu.Item onClick={() => askVeda('freeSlot')}>{t('webCalendar.ask.freeSlotLabel')}</Menu.Item>
            <Menu.Item onClick={() => askVeda('tomorrow')}>{t('webCalendar.ask.tomorrowLabel')}</Menu.Item>
          </Menu.Dropdown>
        </Menu>
        {!wide && (
          <ActionIcon variant="default" onClick={() => setFiltersOpen(true)} aria-label={t('webCalendar.filters')}>
            <IconAdjustmentsHorizontal size={16} />
          </ActionIcon>
        )}
        {!phone && (
          <Tooltip label={t('webCalendar.keys.title')}>
            <ActionIcon variant="subtle" color="neutral" onClick={() => setKeysOpen(true)} aria-label={t('webCalendar.keys.title')}>
              <IconKeyboard size={16} />
            </ActionIcon>
          </Tooltip>
        )}
      </div>

      {/* ---------- AI agenda line + warnings ---------- */}
      <div className={classes.strip}>
        <IconSparkles size={16} style={{ flex: 'none', color: 'var(--color-action-primary)' }} aria-hidden />
        <div className={classes.stripText}>
          {agendaLine ? (
            <>
              <b>{t('webCalendar.ai.lead')}</b> {agendaLine.join(' · ')}
            </>
          ) : dayQ.isError ? (
            t('webCalendar.ai.unavailable')
          ) : (
            t('webCalendar.ai.loading')
          )}
        </div>
        {warnings.length > 0 && <WarningsMenu warnings={warnings} t={t} locale={locale} onPick={(w) => pickDay(dayjs(w.day))} />}
      </div>

      {/* ---------- body ---------- */}
      <div className={classes.body}>
        {wide && <aside className={classes.side}>{filters}</aside>}
        <main className={classes.main}>
          {view.isError && !data ? (
            <Stack align="center" justify="center" style={{ flex: 1 }} gap="xs" p="md">
              <Text size="sm" c="dimmed" ta="center">
                {t('webCalendar.loadFailed')}
              </Text>
              <Button size="xs" variant="light" leftSection={<IconRefresh size={14} />} onClick={() => void view.refetch()}>
                {t('webCalendar.retry')}
              </Button>
            </Stack>
          ) : !data ? (
            <Stack align="center" justify="center" style={{ flex: 1 }}>
              <Loader size="sm" />
            </Stack>
          ) : mode === 'month' ? (
            <MonthGrid
              days={days}
              anchor={anchor}
              items={items}
              warnings={warnings}
              colourBy={prefs.colourBy}
              locale={locale}
              t={t}
              compact={phone}
              onOpen={(item, rect) => setOpen({ item, rect })}
              onMove={doMove}
              onPickDay={pickDay}
              viewerId={viewerId}
              onOpenList={openList}
            />
          ) : mode === 'agenda' ? (
            <AgendaList days={days} items={items} colourBy={prefs.colourBy} locale={locale} t={t} onOpen={(item, rect) => setOpen({ item, rect })} />
          ) : (
            <TimeGrid
              days={days}
              items={items}
              colourBy={prefs.colourBy}
              workHours={data.workHours}
              locale={locale}
              t={t}
              onOpen={(item, rect) => setOpen({ item, rect })}
              onMove={doMove}
              onPickDay={pickDay}
              viewerId={viewerId}
              onOpenList={openList}
            />
          )}
          {data && items.length === 0 && mode !== 'agenda' && (
            <Text size="xs" c="dimmed" ta="center" p={6} style={{ borderTop: '1px solid var(--color-border-default)' }}>
              {(data.items.length ? t('webCalendar.empty.filtered') : t('webCalendar.empty.range'))}
            </Text>
          )}
        </main>
      </div>

      {list && !open && (
        <GroupPopover
          key={`${list.title}|${list.rect.top}|${list.rect.left}`}
          title={list.title}
          subtitle={list.subtitle}
          items={list.items}
          anchor={list.rect}
          colourBy={prefs.colourBy}
          locale={locale}
          t={t}
          onClose={() => setList(null)}
          onPick={(item, rect) => {
            setList(null);
            setOpen({ item, rect });
          }}
        />
      )}

      {open && (
        <ItemPopover
          key={open.item.key}
          item={open.item}
          anchor={open.rect}
          colourBy={prefs.colourBy}
          locale={locale}
          t={t}
          busy={move.isPending || done.isPending}
          onClose={() => setOpen(null)}
          onOpenLink={openLink}
          onDone={doDone}
          onMove={doMove}
        />
      )}

      <Drawer opened={filtersOpen} onClose={() => setFiltersOpen(false)} title={t('webCalendar.filters')} position="right" size={300}>
        {filters}
      </Drawer>

      <Modal opened={keysOpen} onClose={() => setKeysOpen(false)} title={t('webCalendar.keys.title')} size="sm">
        <Stack gap={6}>
          {(
            [
              ['T', 'webCalendar.key.today'],
              ['D', 'webCalendar.key.day'],
              ['W', 'webCalendar.key.week'],
              ['M', 'webCalendar.key.month'],
              ['A', 'webCalendar.key.agenda'],
              ['← / K', 'webCalendar.key.prev'],
              ['→ / J', 'webCalendar.key.next'],
              ['?', 'webCalendar.key.help'],
            ] as Array<[string, AppKey]>
          ).map(([k, label]) => (
            <Group key={k} justify="space-between">
              <Text size="sm">{t(label)}</Text>
              <Kbd size="xs">{k}</Kbd>
            </Group>
          ))}
          <Text size="xs" c="dimmed" mt={4}>
            {t('webCalendar.keys.drag')}
          </Text>
        </Stack>
      </Modal>
    </div>
  );
}

function loadPrefsSafe(): Prefs {
  return { mode: null, colourBy: 'person', quick: 'mine', hiddenTypes: [], hiddenPeople: [] };
}

function PersonRow(props: { p: CalendarPerson; on: boolean; t: ReturnType<typeof useT>['t']; onToggle: () => void; onOnly: () => void }) {
  const { p, on, t } = props;
  return (
    <Group gap={0} wrap="nowrap">
      <UnstyledButton className={classes.personRow} onClick={props.onToggle} aria-pressed={on} title={p.role || undefined}>
        <span className={`${classes.swatch} ${on ? '' : classes.swatchOff}`} style={{ '--swatch': seriesVar(personSeries(p.id)) } as CSSProperties} />
        <span className={classes.personName}>
          {p.me ? t('webCalendar.me', { name: p.name }) : p.name || '—'}
        </span>
        {p.kind === 'ai' && (
          <Badge size="xs" variant="light" color={p.mine ? 'primary' : 'neutral'}>
            {t('webCalendar.aiBadge')}
          </Badge>
        )}
      </UnstyledButton>
      <Tooltip label={t('webCalendar.only')}>
        <ActionIcon size="xs" variant="subtle" color="neutral" onClick={props.onOnly} aria-label={t('webCalendar.onlyName', { name: p.name })}>
          <span style={{ fontSize: 10, fontWeight: 700 }}>1</span>
        </ActionIcon>
      </Tooltip>
    </Group>
  );
}

function WarningsMenu(props: { warnings: CalendarWarning[]; t: ReturnType<typeof useT>['t']; locale: string; onPick: (w: CalendarWarning) => void }) {
  const { warnings, t, locale } = props;
  return (
    <Menu position="bottom-end" withinPortal>
      <Menu.Target>
        <Button size="compact-xs" color="warning" variant="light" leftSection={<IconAlertTriangle size={14} />}>
          {t('webCalendar.warn.count', { n: warnings.length })}
        </Button>
      </Menu.Target>
      <Menu.Dropdown style={{ maxWidth: 340 }}>
        {warnings.slice(0, 12).map((w) => {
          const day = new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(`${w.day}T12:00:00`));
          return (
            <Menu.Item key={`${w.kind}-${w.ownerId}-${w.day}`} onClick={() => props.onPick(w)}>
              <Text size="xs">
                {w.kind === 'overload'
                  ? t('webCalendar.warn.overload', { name: w.ownerName, day, n: w.count, cap: w.cap ?? 0 })
                  : t('webCalendar.warn.clash', { name: w.ownerName, day, n: w.count })}
              </Text>
            </Menu.Item>
          );
        })}
        {warnings.length > 12 && <Menu.Label>{t('webCalendar.more', { n: warnings.length - 12 })}</Menu.Label>}
      </Menu.Dropdown>
    </Menu>
  );
}
