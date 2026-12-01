'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Checkbox,
  Group,
  Loader,
  Modal,
  MultiSelect,
  SegmentedControl,
  Select,
  Stack,
  Switch,
  Tabs,
  Text,
  Textarea,
  TextInput,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  IconAlertTriangle,
  IconArrowBackUp,
  IconCode,
  IconEye,
  IconLayoutDashboard,
  IconLayoutGrid,
  IconPlus,
  IconSearch,
  IconSparkles,
  IconTrash,
} from '@tabler/icons-react';
import { useT, type AppKey } from '@/i18n/app';
import { usePermissions } from '@/hooks/usePermissions';
import { DashboardIcon, DASHBOARD_ICON_NAMES } from '@/components/custom-dashboards/icons';
import { dashboardsApi, DASHBOARDS_KEY } from '@/components/custom-dashboards/api';
import { useTeamMembers } from '@/components/task-engine/settings/useTaskEngineRefs';
import { WidgetCard } from '@/components/desktop/widgets/WidgetCard';
import { CUSTOM_WIDGET_DEF } from '@/components/desktop/widgets/registry';
import { customDef } from '@/components/desktop/widgets/kinds/Custom';
import { PHONE_ROW, footprint, span } from '@/components/desktop/widgets/grid';
import { SIZE_CELLS, SIZE_ORDER, type WidgetProps, type WidgetSize } from '@/components/desktop/widgets/types';
import { useAllDesks, deskName } from '@/components/desktop/desks/api';
import {
  WIDGET_COLORS,
  WIDGET_COLOR_VAR,
  WIDGETS_KEY,
  colorVar,
  widgetsApi,
  type CustomWidget,
  type CustomWidgetSummary,
  type WidgetColor,
} from './api';
import { WidgetFrame } from './WidgetFrame';
import classes from './studio.module.css';

/** The stage's grid unit (px): a little under the desktop's, so every size fits side by side. */
const UNIT = 76;

const SIZE_KEY: Record<WidgetSize, AppKey> = {
  small: 'webDesktopWidgets.menu.small',
  medium: 'webDesktopWidgets.menu.medium',
  large: 'webDesktopWidgets.menu.large',
  xlarge: 'webDesktopWidgets.menu.xlarge',
};

const EXAMPLES: AppKey[] = [
  'webWidgetStudio.example.dispatch',
  'webWidgetStudio.example.followups',
  'webWidgetStudio.example.stock',
  'webWidgetStudio.example.calls',
];

type Details = {
  name: string;
  description: string;
  icon: string;
  color: WidgetColor;
  sizes: WidgetSize[];
  defaultSize: WidgetSize;
  visibleToRoles: string[];
  visibleToUserIds: string[];
};

const detailsOf = (w: CustomWidget): Details => ({
  name: w.name,
  description: w.description ?? '',
  icon: w.icon,
  color: w.color,
  sizes: w.sizes,
  defaultSize: w.defaultSize,
  visibleToRoles: w.visibleToRoles,
  visibleToUserIds: w.visibleToUserIds,
});

/** The widget at every size, in desktop glass (the same WidgetCard as the desktop). */
type Clips = Record<string, { count: number; samples: string[] }>;

/**
 * The widget at every size, in desktop glass (the same WidgetCard as the desktop). "Desktop" shows
 * the desktop grid sizes; "Phone" shows each size as a phone lays it out (full width, phone rows).
 * Every frame reports words that do not fit; they are flagged under the preview and up to the studio.
 */
function Stage({
  widget,
  html,
  details,
  onClips,
}: {
  widget: CustomWidget;
  html: string;
  details: Details;
  onClips: (c: Clips) => void;
}) {
  const { t } = useT();
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1000);
  const [pick, setPick] = useState<"desktop" | "phone" | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // A narrow screen previews as a phone unless the member picked a view.
  const view = pick ?? (width < 760 ? "phone" : "desktop");
  const [clips, setClips] = useState<Clips>({});
  const report = useRef((size: WidgetSize, count: number, samples: string[]) => {
    setClips((c) => (c[size]?.count === count ? c : { ...c, [size]: { count, samples } }));
  });
  useEffect(() => setClips({}), [html, view]);
  useEffect(() => onClips(clips), [clips, onClips]);

  // The frame only reloads when the page, its colour or the view changes, not on every keystroke of the name.
  const { id } = widget;
  const { color } = details;
  const Body = useMemo<ComponentType<WidgetProps>>(() => {
    const B = ({ size }: WidgetProps) => (
      <WidgetFrame key={view} widgetId={id} html={html} color={color} size={size} canManage onClip={(n, smp) => report.current(size, n, smp)} />
    );
    return B;
  }, [id, html, color, view]);
  const def = useMemo(() => customDef({ ...CUSTOM_WIDGET_DEF, Body }, { ...widget, ...details }), [Body, widget, details]);
  const phoneWidth = Math.min(358, Math.max(240, width - 8));
  const sizeStyle = (size: WidgetSize) => {
    if (view === "phone") return { width: phoneWidth, height: span(footprint(size, "sm").h, PHONE_ROW) };
    const { w, h } = SIZE_CELLS[size];
    return { width: span(w, UNIT), height: span(h, UNIT) };
  };
  return (
    <div ref={box}>
      <SegmentedControl
        size="xs"
        radius="xl"
        mb="lg"
        value={view}
        onChange={(v) => setPick(v as "desktop" | "phone")}
        data={[
          { value: "desktop", label: t("webWidgetStudio.stage.desktop") },
          { value: "phone", label: t("webWidgetStudio.stage.phone") },
        ]}
        data-testid="studio-view"
      />
      <div className={classes.sizes} data-testid="studio-stage" data-view={view}>
        {SIZE_ORDER.map((size) => {
          const style = sizeStyle(size);
          const on = details.sizes.includes(size);
          const clipped = on && (clips[size]?.count ?? 0) > 0;
          return (
            <div key={size} className={classes.sizeCol}>
              {on ? (
                <div style={style} data-testid={`studio-preview-${size}`} data-clipped={clipped ? "true" : "false"}>
                  <WidgetCard def={def} size={size} settings={{ widgetId: widget.id }} onSettings={() => undefined} />
                </div>
              ) : (
                <div className={classes.sizeOff} style={style}>
                  {t("webWidgetStudio.stage.off")}
                </div>
              )}
              <span className={classes.sizeLabel}>
                {t(SIZE_KEY[size])}
                {size === details.defaultSize && on ? ` · ${t("webWidgetStudio.stage.default")}` : ""}
              </span>
              {clipped ? (
                <span className={classes.clipNote} data-testid={`studio-clip-${size}`}>
                  <IconAlertTriangle size={13} aria-hidden />
                  {t("webWidgetStudio.clip.here")}
                </span>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Widget Studio: describe a widget in plain words, the AI writes it; live previews at every
 * size; edit, regenerate, version history and restore; who it is for; publish; put it on a desk,
 * in a dashboard or on my desktop; and "make widgets from a dashboard". Web page and Desktop app.
 */
export function WidgetStudio() {
  const { t } = useT();
  const qc = useQueryClient();
  const { userRole } = usePermissions();
  const isOwnerAdmin = userRole === 'owner' || userRole === 'admin' || userRole === 'super_admin';
  const list = useQuery({ queryKey: [...WIDGETS_KEY, 'studio'], queryFn: widgetsApi.studio });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [prompt, setPrompt] = useState('');
  const [tab, setTab] = useState<string | null>('preview');
  const [code, setCode] = useState('');
  const [viewVersion, setViewVersion] = useState<{ version: number; html: string } | null>(null);
  const [fromDashOpen, setFromDashOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [clips, setClips] = useState<Clips>({});
  const onClips = useCallback((c: Clips) => setClips(c), []);

  const widgets = useMemo(() => list.data?.widgets ?? [], [list.data]);
  const selected = useQuery({
    queryKey: [...WIDGETS_KEY, 'one', selectedId],
    queryFn: () => widgetsApi.get(selectedId!),
    enabled: !!selectedId,
  });
  const widget = selectedId ? selected.data : undefined;
  const [details, setDetails] = useState<Details | null>(null);
  useEffect(() => {
    if (!widget) return setDetails(null);
    setDetails(detailsOf(widget));
    setCode(widget.html);
    setViewVersion(null);
    setConfirmDelete(false);
  }, [widget]);

  const versions = useQuery({
    queryKey: [...WIDGETS_KEY, 'versions', selectedId],
    queryFn: () => widgetsApi.versions(selectedId!),
    enabled: !!selectedId,
  });
  const dashboards = useQuery({ queryKey: DASHBOARDS_KEY, queryFn: dashboardsApi.list });
  const desks = useAllDesks(isOwnerAdmin);
  const { data: members = [] } = useTeamMembers();

  const refresh = (id?: string) => {
    void qc.invalidateQueries({ queryKey: WIDGETS_KEY });
    if (id) setSelectedId(id);
  };
  const fail = (e: unknown) =>
    notifications.show({ color: 'red', message: (e as { message?: string })?.message || t('webWidgetStudio.failed') });

  const generate = useMutation({
    mutationFn: () => widgetsApi.generate({ prompt: prompt.trim(), widgetId: selectedId ?? undefined }),
    onSuccess: (res) => {
      const w = res.widget as CustomWidget;
      setPrompt('');
      refresh(w.id);
      notifications.show({ color: 'green', message: t(selectedId ? 'webWidgetStudio.regenerated' : 'webWidgetStudio.generated') });
    },
    onError: fail,
  });
  const save = useMutation({
    mutationFn: (body: Parameters<typeof widgetsApi.update>[1]) => widgetsApi.update(selectedId!, body),
    onSuccess: (w) => {
      refresh(w.id);
      notifications.show({ color: 'green', message: t('webWidgetStudio.saved') });
    },
    onError: fail,
  });
  const restore = useMutation({
    mutationFn: (version: number) => widgetsApi.restore(selectedId!, version),
    onSuccess: (w) => {
      refresh(w.id);
      notifications.show({ color: 'green', message: t('webWidgetStudio.restored') });
    },
    onError: fail,
  });
  const remove = useMutation({
    mutationFn: () => widgetsApi.remove(selectedId!),
    onSuccess: () => {
      setSelectedId(null);
      refresh();
    },
    onError: fail,
  });
  const place = useMutation({
    mutationFn: (body: Parameters<typeof widgetsApi.place>[1]) => widgetsApi.place(selectedId!, body),
    onSuccess: () => notifications.show({ color: 'green', message: t('webWidgetStudio.placed') }),
    onError: fail,
  });

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? widgets.filter((w) => `${w.name} ${w.description ?? ''}`.toLowerCase().includes(q)) : widgets;
  }, [widgets, query]);

  const clippedSizes = SIZE_ORDER.filter((s) => (clips[s]?.count ?? 0) > 0 && !!details?.sizes.includes(s));
  const clipAlert =
    clippedSizes.length > 0 ? (
      <Alert variant="light" color="yellow" icon={<IconAlertTriangle size={16} />} title={t('webWidgetStudio.clip.title')} data-testid="studio-clip-warning">
        {t('webWidgetStudio.clip.body', { sizes: clippedSizes.map((s) => t(SIZE_KEY[s])).join(', ') })}
      </Alert>
    ) : null;
  const dirty = !!widget && !!details && JSON.stringify(detailsOf(widget)) !== JSON.stringify(details);
  const toggleSize = (s: WidgetSize, on: boolean) => {
    if (!details) return;
    const sizes = SIZE_ORDER.filter((x) => (x === s ? on : details.sizes.includes(x)));
    if (!sizes.length) return;
    setDetails({ ...details, sizes, defaultSize: sizes.includes(details.defaultSize) ? details.defaultSize : sizes[0] });
  };

  const addToDesktop = () => {
    if (!widget) return;
    const detail = { widgetId: widget.id, size: widget.defaultSize, handled: false };
    window.dispatchEvent(new CustomEvent('vq-desktop:add-widget', { detail }));
    notifications.show({ message: t(detail.handled ? 'webWidgetStudio.onDesktop' : 'webWidgetStudio.onDesktopLater') });
  };

  const composer = (
    <div className={classes.composer}>
      <div className={classes.composerRow}>
        <Textarea
          style={{ flex: 1 }}
          autosize
          minRows={1}
          maxRows={5}
          radius="md"
          placeholder={t(widget ? 'webWidgetStudio.prompt.change' : 'webWidgetStudio.prompt.new')}
          aria-label={t('webWidgetStudio.prompt.label')}
          value={prompt}
          onChange={(e) => setPrompt(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && prompt.trim()) generate.mutate();
          }}
          data-testid="studio-prompt"
        />
        <Button
          leftSection={<IconSparkles size={16} />}
          loading={generate.isPending}
          disabled={!prompt.trim()}
          onClick={() => generate.mutate()}
          data-testid="studio-generate"
        >
          {t(widget ? 'webWidgetStudio.regenerate' : 'webWidgetStudio.generate')}
        </Button>
      </div>
      {!widget ? (
        <div className={classes.examples}>
          {EXAMPLES.map((k) => (
            <button key={k} type="button" className={classes.example} onClick={() => setPrompt(t(k))}>
              {t(k)}
            </button>
          ))}
        </div>
      ) : null}
      {generate.isPending ? (
        <Group gap={8}>
          <Loader size="xs" />
          <Text size="xs" c="dimmed">
            {t('webWidgetStudio.writing')}
          </Text>
        </Group>
      ) : null}
    </div>
  );

  return (
    <div className={classes.studio} data-testid="widget-studio">
      <aside className={classes.list}>
        <div className={classes.listHead}>
          <Group justify="space-between">
            <span className={classes.listTitle}>{t('webWidgetStudio.title')}</span>
            <Tooltip label={t('webWidgetStudio.new')}>
              <ActionIcon variant="light" radius="md" onClick={() => setSelectedId(null)} aria-label={t('webWidgetStudio.new')} data-testid="studio-new">
                <IconPlus size={16} />
              </ActionIcon>
            </Tooltip>
          </Group>
          <TextInput size="xs" radius="md" leftSection={<IconSearch size={14} />} placeholder={t('webWidgetStudio.search')} aria-label={t('webWidgetStudio.search')} value={query} onChange={(e) => setQuery(e.currentTarget.value)} />
          <Button size="xs" variant="default" h="auto" py={6} styles={{ label: { whiteSpace: 'normal', textAlign: 'left' } }} leftSection={<IconLayoutDashboard size={14} />} onClick={() => setFromDashOpen(true)} data-testid="studio-from-dashboard">
            {t('webWidgetStudio.fromDashboard.open')}
          </Button>
        </div>
        <div className={classes.listBody}>
          {list.isLoading ? <Loader size="sm" m="md" /> : null}
          {!list.isLoading && shown.length === 0 ? (
            <Text size="xs" c="dimmed" p="sm">
              {t('webWidgetStudio.none')}
            </Text>
          ) : null}
          {shown.map((w: CustomWidgetSummary) => (
            <button
              key={w.id}
              type="button"
              className={`${classes.row} ${selectedId === w.id ? classes.rowActive : ''}`}
              onClick={() => setSelectedId(w.id)}
              data-testid={`studio-item-${w.id}`}
            >
              <span className={classes.rowChip} style={{ background: colorVar(w.color) }}>
                <DashboardIcon name={w.icon} size={15} stroke={2} />
              </span>
              <span style={{ flex: 1, minWidth: 0 }}>
                <span className={classes.rowName} style={{ display: 'block' }}>
                  {w.name}
                </span>
                <span className={classes.rowMeta}>{t(w.status === 'published' ? 'webWidgetStudio.status.published' : 'webWidgetStudio.status.draft')}</span>
              </span>
              <span className={`${classes.dot} ${w.status === 'published' ? classes.dotLive : ''}`} aria-hidden />
            </button>
          ))}
        </div>
      </aside>

      <section className={classes.center}>
        {composer}
        <div className={classes.stage}>
          {!selectedId ? (
            <div className={classes.hero} data-testid="studio-hero">
              <IconLayoutGrid size={30} style={{ margin: '0 auto', color: 'var(--color-text-muted)' }} />
              <div className={classes.heroTitle}>{t('webWidgetStudio.hero.title')}</div>
              <div className={classes.heroSub}>{t('webWidgetStudio.hero.sub')}</div>
            </div>
          ) : !widget || !details ? (
            <Loader size="sm" />
          ) : (
            <Tabs value={tab} onChange={setTab} keepMounted={false}>
              <Tabs.List mb="lg">
                <Tabs.Tab value="preview" leftSection={<IconEye size={14} />}>
                  {t('webWidgetStudio.tab.preview')}
                </Tabs.Tab>
                <Tabs.Tab value="code" leftSection={<IconCode size={14} />} data-testid="studio-tab-code">
                  {t('webWidgetStudio.tab.code')}
                </Tabs.Tab>
              </Tabs.List>
              <Tabs.Panel value="preview">
                {viewVersion ? (
                  <Alert className={classes.banner} variant="light" data-testid="studio-version-banner">
                    <Group justify="space-between">
                      <Text size="sm">{t('webWidgetStudio.versions.viewing', { version: String(viewVersion.version) })}</Text>
                      <Group gap="xs">
                        <Button size="xs" leftSection={<IconArrowBackUp size={14} />} loading={restore.isPending} onClick={() => restore.mutate(viewVersion.version)} data-testid="studio-version-restore">
                          {t('webWidgetStudio.versions.restore')}
                        </Button>
                        <Button size="xs" variant="default" onClick={() => setViewVersion(null)}>
                          {t('webWidgetStudio.versions.back')}
                        </Button>
                      </Group>
                    </Group>
                  </Alert>
                ) : null}
                {clipAlert ? <div className={classes.banner}>{clipAlert}</div> : null}
                <Stage widget={widget} html={viewVersion?.html ?? widget.html} details={details} onClips={onClips} />
              </Tabs.Panel>
              <Tabs.Panel value="code">
                <Stack gap="sm">
                  <Text size="xs" c="dimmed">
                    {t('webWidgetStudio.code.hint')}
                  </Text>
                  <Textarea classNames={{ input: classes.code }} autosize minRows={16} maxRows={30} value={code} onChange={(e) => setCode(e.currentTarget.value)} aria-label={t('webWidgetStudio.tab.code')} data-testid="studio-code" />
                  <Group justify="flex-end">
                    <Button size="xs" disabled={code === widget.html || !code.trim()} loading={save.isPending} onClick={() => save.mutate({ html: code, note: t('webWidgetStudio.code.note') })}>
                      {t('webWidgetStudio.code.save')}
                    </Button>
                  </Group>
                </Stack>
              </Tabs.Panel>
            </Tabs>
          )}
        </div>
      </section>

      <aside className={classes.inspector} data-testid="studio-inspector">
        {!widget || !details ? (
          <Text size="sm" c="dimmed">
            {t('webWidgetStudio.inspector.empty')}
          </Text>
        ) : (
          <>
            <div className={classes.section}>
              <Group justify="space-between">
                <span className={classes.sectionTitle}>{t('webWidgetStudio.inspector.details')}</span>
                <Badge variant="light" color={widget.status === 'published' ? 'green' : 'gray'} data-testid="studio-status">
                  {t(widget.status === 'published' ? 'webWidgetStudio.status.published' : 'webWidgetStudio.status.draft')}
                </Badge>
              </Group>
              <TextInput size="xs" label={t('webWidgetStudio.field.name')} value={details.name} maxLength={80} onChange={(e) => setDetails({ ...details, name: e.currentTarget.value })} data-testid="studio-name" />
              <TextInput size="xs" label={t('webWidgetStudio.field.description')} value={details.description} maxLength={300} onChange={(e) => setDetails({ ...details, description: e.currentTarget.value })} />
              <Select
                size="xs"
                label={t('webWidgetStudio.field.icon')}
                searchable
                data={DASHBOARD_ICON_NAMES}
                value={details.icon}
                onChange={(v) => v && setDetails({ ...details, icon: v })}
                leftSection={<DashboardIcon name={details.icon} size={14} />}
                allowDeselect={false}
              />
              <div>
                <Text size="xs" fw={500} mb={6}>
                  {t('webWidgetStudio.field.color')}
                </Text>
                <div className={classes.swatches}>
                  {WIDGET_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      aria-label={c}
                      aria-pressed={details.color === c}
                      className={`${classes.swatch} ${details.color === c ? classes.swatchOn : ''}`}
                      style={{ background: WIDGET_COLOR_VAR[c] }}
                      onClick={() => setDetails({ ...details, color: c })}
                    />
                  ))}
                </div>
              </div>
            </div>

            <div className={classes.section}>
              <span className={classes.sectionTitle}>{t('webWidgetStudio.inspector.sizes')}</span>
              <Group gap="sm">
                {SIZE_ORDER.map((s) => (
                  <Checkbox key={s} size="xs" label={t(SIZE_KEY[s])} checked={details.sizes.includes(s)} onChange={(e) => toggleSize(s, e.currentTarget.checked)} data-testid={`studio-size-${s}`} />
                ))}
              </Group>
              <Select
                size="xs"
                label={t('webWidgetStudio.field.defaultSize')}
                data={details.sizes.map((s) => ({ value: s, label: t(SIZE_KEY[s]) }))}
                value={details.defaultSize}
                onChange={(v) => v && setDetails({ ...details, defaultSize: v as WidgetSize })}
                allowDeselect={false}
              />
            </div>

            <div className={classes.section}>
              <span className={classes.sectionTitle}>{t('webWidgetStudio.inspector.people')}</span>
              <MultiSelect
                size="xs"
                label={t('webWidgetStudio.field.roles')}
                description={t('webWidgetStudio.field.rolesHint')}
                data={[
                  { value: 'manager', label: t('webSettings.role.manager') },
                  { value: 'agent', label: t('webSettings.role.agent') },
                ]}
                value={details.visibleToRoles}
                onChange={(v) => setDetails({ ...details, visibleToRoles: v })}
              />
              <MultiSelect
                size="xs"
                label={t('webWidgetStudio.field.people')}
                searchable
                clearable
                data={members.map((m) => ({ value: m.id, label: m.name }))}
                value={details.visibleToUserIds}
                onChange={(v) => setDetails({ ...details, visibleToUserIds: v })}
              />
            </div>

            {dirty ? (
              <Button size="xs" loading={save.isPending} disabled={!details.name.trim()} onClick={() => save.mutate({ ...details, description: details.description })} data-testid="studio-save">
                {t('webWidgetStudio.save')}
              </Button>
            ) : null}

            <div className={classes.section}>
              <span className={classes.sectionTitle}>{t('webWidgetStudio.inspector.publish')}</span>
              {widget.status !== 'published' ? clipAlert : null}
              <Switch
                size="sm"
                label={t('webWidgetStudio.field.published')}
                description={t('webWidgetStudio.field.publishedHint')}
                checked={widget.status === 'published'}
                onChange={(e) => save.mutate({ status: e.currentTarget.checked ? 'published' : 'draft' })}
                data-testid="studio-publish"
              />
              {widget.status === 'published' ? (
                <Stack gap={8}>
                  <Button size="xs" variant="light" onClick={addToDesktop} data-testid="studio-add-desktop">
                    {t('webWidgetStudio.place.desktop')}
                  </Button>
                  {isOwnerAdmin && (desks.data?.desks.length ?? 0) > 0 ? (
                    <Select
                      size="xs"
                      placeholder={t('webWidgetStudio.place.desk')}
                      aria-label={t('webWidgetStudio.place.desk')}
                      data={desks.data!.desks.map((d) => ({ value: d.id, label: deskName(d, t) }))}
                      value={null}
                      onChange={(v) => v && place.mutate({ deskId: v, size: widget.defaultSize })}
                      data-testid="studio-place-desk"
                    />
                  ) : null}
                  {(dashboards.data?.dashboards.length ?? 0) > 0 ? (
                    <Select
                      size="xs"
                      searchable
                      placeholder={t('webWidgetStudio.place.dashboard')}
                      aria-label={t('webWidgetStudio.place.dashboard')}
                      data={dashboards.data!.dashboards.map((d) => ({ value: d.id, label: d.displayName }))}
                      value={null}
                      onChange={(v) => v && place.mutate({ dashboardId: v, size: widget.defaultSize })}
                      data-testid="studio-place-dashboard"
                    />
                  ) : null}
                </Stack>
              ) : null}
            </div>

            {widget.tools.length ? (
              <div className={classes.section}>
                <span className={classes.sectionTitle}>{t('webWidgetStudio.inspector.data')}</span>
                <Group gap={4}>
                  {widget.tools.map((tool) => (
                    <Badge key={tool} variant="default" radius="sm" size="sm" tt="none">
                      {tool}
                    </Badge>
                  ))}
                </Group>
              </div>
            ) : null}

            <div className={classes.section} data-testid="studio-versions">
              <span className={classes.sectionTitle}>{t('webWidgetStudio.inspector.versions')}</span>
              {(versions.data ?? []).slice(0, 12).map((v) => (
                <div key={v.id} className={classes.version}>
                  <Badge size="xs" variant={v.version === widget.version ? 'filled' : 'light'}>
                    v{v.version}
                  </Badge>
                  <span className={classes.versionText} title={v.prompt || v.note || ''}>
                    {v.note || v.prompt || t('webWidgetStudio.versions.noNote')}
                  </span>
                  {v.version !== widget.version ? (
                    <Button
                      size="compact-xs"
                      variant="subtle"
                      onClick={async () => {
                        const old = await widgetsApi.version(widget.id, v.version);
                        setTab('preview');
                        setViewVersion({ version: v.version, html: old.html });
                      }}
                      data-testid={`studio-version-${v.version}`}
                    >
                      {t('webWidgetStudio.versions.view')}
                    </Button>
                  ) : null}
                </div>
              ))}
            </div>

            <Group justify="flex-start">
              {confirmDelete ? (
                <Group gap="xs">
                  <Text size="xs">{t('webWidgetStudio.deleteConfirm')}</Text>
                  <Button size="compact-xs" color="red" loading={remove.isPending} onClick={() => remove.mutate()} data-testid="studio-delete-confirm">
                    {t('webWidgetStudio.delete')}
                  </Button>
                  <Button size="compact-xs" variant="default" onClick={() => setConfirmDelete(false)}>
                    {t('app.cancel')}
                  </Button>
                </Group>
              ) : (
                <Button size="xs" variant="subtle" color="red" leftSection={<IconTrash size={14} />} onClick={() => setConfirmDelete(true)}>
                  {t('webWidgetStudio.delete')}
                </Button>
              )}
            </Group>
          </>
        )}
      </aside>

      <FromDashboardModal
        opened={fromDashOpen}
        onClose={() => setFromDashOpen(false)}
        dashboards={(dashboards.data?.dashboards ?? []).map((d) => ({ id: d.id, name: d.displayName }))}
        onDone={(firstId) => refresh(firstId)}
      />
    </div>
  );
}

/** "Make widgets from this dashboard": the AI splits it into its key numbers, lists and charts. */
function FromDashboardModal({
  opened,
  onClose,
  dashboards,
  onDone,
}: {
  opened: boolean;
  onClose: () => void;
  dashboards: { id: string; name: string }[];
  onDone: (firstId?: string) => void;
}) {
  const { t } = useT();
  const [dashboardId, setDashboardId] = useState<string | null>(null);
  const [publish, setPublish] = useState(false);
  const run = useMutation({
    mutationFn: () => widgetsApi.fromDashboard(dashboardId!, { publish }),
    onSuccess: (res) => {
      notifications.show({
        color: 'green',
        message: t('webWidgetStudio.fromDashboard.done', { count: String(res.widgets.length), skipped: String(res.skipped) }),
      });
      onDone(res.widgets[0]?.id);
      onClose();
    },
    onError: (e: unknown) => notifications.show({ color: 'red', message: (e as { message?: string })?.message || t('webWidgetStudio.failed') }),
  });
  return (
    <Modal opened={opened} onClose={onClose} title={t('webWidgetStudio.fromDashboard.title')} radius="lg" data-testid="studio-from-dashboard-modal">
      <Stack gap="md">
        <Text size="sm" c="dimmed">
          {t('webWidgetStudio.fromDashboard.intro')}
        </Text>
        <Select
          label={t('webWidgetStudio.fromDashboard.pick')}
          searchable
          data={dashboards.map((d) => ({ value: d.id, label: d.name }))}
          value={dashboardId}
          onChange={setDashboardId}
          data-testid="studio-from-dashboard-pick"
        />
        <Switch label={t('webWidgetStudio.fromDashboard.publish')} checked={publish} onChange={(e) => setPublish(e.currentTarget.checked)} />
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            {t('app.cancel')}
          </Button>
          <Button leftSection={<IconSparkles size={16} />} disabled={!dashboardId} loading={run.isPending} onClick={() => run.mutate()} data-testid="studio-from-dashboard-run">
            {t('webWidgetStudio.fromDashboard.run')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

export default WidgetStudio;
