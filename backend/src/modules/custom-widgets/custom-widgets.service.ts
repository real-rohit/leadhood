import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, lt, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  customDashboards,
  customWidgets,
  customWidgetVersions,
  organizationMemberships,
  users,
} from '../../core/database/schema/index.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import {
  CustomDashboardsService,
  canManageDashboards,
  canViewDashboard,
  type DashboardViewer,
} from '../custom-dashboards/custom-dashboards.service.js';
import { DashboardDesksService } from '../custom-dashboards/dashboard-desks.service.js';
import { isDashboardIcon } from '../custom-dashboards/dashboard-icons.js';
import { MCP_TOOLS } from '../mcp/mcp-tools.catalog.js';
import {
  dashboardCallScopesForRole,
  toolsHiddenForRole,
} from '../mcp/mcp-role-scopes.util.js';
import {
  CUSTOM_WIDGET_MAX_HTML,
  cleanSizes,
  cleanTools,
  dashboardSplitPrompt,
  insertWidgetBlock,
  isWidgetColor,
  isWidgetSize,
  parseSplitReply,
  parseWidgetReply,
  pickTools,
  toolsInHtml,
  widgetSystemPrompt,
  type ToolBrief,
  type WidgetSize,
  type WidgetSpec,
} from './custom-widgets.util.js';

const MAX_VERSIONS = 50;
const AI_OP = 'widget_studio';
/** The dashboard HTML the model reads when splitting it (the rest is cut). */
const MAX_DASHBOARD_CHARS = 60_000;

export type WidgetViewer = DashboardViewer;

export type WidgetInput = {
  name?: string;
  description?: string | null;
  icon?: string | null;
  color?: string;
  html?: string;
  sizes?: string[];
  defaultSize?: string;
  tools?: string[];
  prompt?: string | null;
  status?: string;
  visibleToRoles?: string[];
  visibleToUserIds?: string[];
  note?: string;
};

/** Same people as custom dashboards: owner / admin and roles that manage workflows. */
export const canManageWidgets = canManageDashboards;

/** Studio sees drafts too; everyone else only published widgets that are for them. */
export function canViewWidget(
  viewer: { role: string; userId: string },
  row: { status: string; visibleToRoles: string[] | null; visibleToUserIds: string[] | null },
) {
  if (canManageWidgets(viewer.role)) return true;
  return row.status === 'published' && canViewDashboard(viewer, row);
}

/** Tools this viewer may use from a widget (same rule as the dashboard bridge). */
export function toolCatalogFor(role: string): ToolBrief[] {
  const scopes = dashboardCallScopesForRole(role);
  const all = scopes.includes('*');
  const hidden = toolsHiddenForRole(role);
  return MCP_TOOLS.filter((t) => (all || scopes.includes(t.scope)) && !hidden.has(t.name)).map((t) => ({
    name: t.name,
    description: String(t.description || '').slice(0, 180),
    readOnly: t.annotations?.readOnlyHint === true,
  }));
}

@Injectable()
export class CustomWidgetsService {
  private readonly log = new Logger(CustomWidgetsService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly dashboards: CustomDashboardsService,
    private readonly desks: DashboardDesksService,
    @Optional() private readonly aiCore?: AiCoreService,
  ) {}

  private get db() {
    return this.database.db;
  }

  private assertManage(viewer: WidgetViewer) {
    if (!canManageWidgets(viewer.role)) {
      throw new ForbiddenException('Your role cannot add or edit widgets');
    }
  }

  private assertHtml(html: string) {
    if (!html.trim()) throw new BadRequestException('Widget HTML is empty');
    if (Buffer.byteLength(html, 'utf8') > CUSTOM_WIDGET_MAX_HTML) {
      throw new BadRequestException('Widget HTML is larger than 256 KB');
    }
  }

  private async cleanUserIds(viewer: WidgetViewer, ids: string[] | undefined) {
    if (ids === undefined) return undefined;
    const unique = [...new Set(ids.filter((x) => typeof x === 'string'))];
    if (!unique.length) return [];
    const found = await this.db
      .select({ userId: organizationMemberships.userId })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, viewer.organizationId),
          inArray(organizationMemberships.userId, unique),
        ),
      );
    const ok = new Set(found.map((r) => r.userId));
    if (unique.some((id) => !ok.has(id))) {
      throw new BadRequestException('Some chosen people are not members of this organization');
    }
    return unique;
  }

  /** Validated fields of an input (create or update). */
  private fields(input: WidgetInput) {
    const out: Partial<typeof customWidgets.$inferInsert> = {};
    if (input.name !== undefined) {
      const name = String(input.name).trim().slice(0, 80);
      if (!name) throw new BadRequestException('Widget name is required');
      out.name = name;
    }
    if (input.description !== undefined) out.description = input.description?.trim().slice(0, 300) || null;
    if (input.icon !== undefined) {
      if (input.icon && !isDashboardIcon(input.icon)) throw new BadRequestException('Unknown widget icon');
      out.icon = input.icon || null;
    }
    if (input.color !== undefined) {
      if (!isWidgetColor(input.color)) throw new BadRequestException('Unknown widget colour');
      out.color = input.color;
    }
    if (input.sizes !== undefined) out.sizes = cleanSizes(input.sizes);
    if (input.defaultSize !== undefined) {
      if (!isWidgetSize(input.defaultSize)) throw new BadRequestException('Unknown widget size');
      out.defaultSize = input.defaultSize;
    }
    if (input.tools !== undefined) out.tools = cleanTools(input.tools);
    if (input.prompt !== undefined) out.prompt = input.prompt?.trim().slice(0, 4000) || null;
    if (input.status !== undefined) {
      if (input.status !== 'draft' && input.status !== 'published')
        throw new BadRequestException('Status must be draft or published');
      out.status = input.status;
    }
    if (input.visibleToRoles !== undefined)
      out.visibleToRoles = input.visibleToRoles.filter((r) => r === 'manager' || r === 'agent');
    return out;
  }

  private summary(r: typeof customWidgets.$inferSelect & { updatedByName?: string | null }) {
    return {
      id: r.id,
      name: r.name,
      description: r.description,
      icon: r.icon || 'chart-pie',
      color: r.color,
      sizes: r.sizes,
      defaultSize: r.defaultSize,
      tools: r.tools,
      status: r.status,
      visibleToRoles: r.visibleToRoles,
      visibleToUserIds: r.visibleToUserIds,
      sourceDashboardId: r.sourceDashboardId,
      version: r.version,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      updatedByName: r.updatedByName ?? null,
    };
  }

  /** studio: the Widget Studio list (drafts included, manage only). Otherwise the gallery list. */
  async list(viewer: WidgetViewer, opts: { studio?: boolean; withHtml?: boolean } = {}) {
    if (opts.studio) this.assertManage(viewer);
    const rows = await this.db
      .select({ w: customWidgets, updatedByName: users.name })
      .from(customWidgets)
      .leftJoin(users, eq(users.id, customWidgets.updatedByUserId))
      .where(and(eq(customWidgets.organizationId, viewer.organizationId), isNull(customWidgets.deletedAt)))
      .orderBy(asc(customWidgets.name));
    const shown = rows
      .map((r) => ({ ...r.w, updatedByName: r.updatedByName }))
      // The gallery shows published widgets only, even to the people who manage them.
      .filter((w) => opts.studio || (w.status === 'published' && canViewDashboard(viewer, w)));
    return {
      canManage: canManageWidgets(viewer.role),
      widgets: shown.map((w) => (opts.withHtml ? { ...this.summary(w), html: w.html } : this.summary(w))),
    };
  }

  private async findRow(viewer: WidgetViewer, id: string) {
    const [row] = await this.db
      .select()
      .from(customWidgets)
      .where(
        and(
          eq(customWidgets.id, id),
          eq(customWidgets.organizationId, viewer.organizationId),
          isNull(customWidgets.deletedAt),
        ),
      )
      .limit(1);
    if (!row || !canViewWidget(viewer, row)) throw new NotFoundException('Widget not found');
    return row;
  }

  /** Throws unless the viewer may run this widget (used by the data bridge). */
  async assertCanView(viewer: WidgetViewer, id: string) {
    const row = await this.findRow(viewer, id);
    return { id: row.id, name: row.name };
  }

  async get(viewer: WidgetViewer, id: string) {
    const row = await this.findRow(viewer, id);
    return { ...this.summary(row), html: row.html, prompt: row.prompt, canManage: canManageWidgets(viewer.role) };
  }

  async create(viewer: WidgetViewer, input: WidgetInput & { sourceDashboardId?: string | null; sourceKey?: string | null }) {
    this.assertManage(viewer);
    const f = this.fields(input);
    if (!f.name) throw new BadRequestException('Widget name is required');
    const html = String(input.html ?? '');
    this.assertHtml(html);
    const sizes = (f.sizes as WidgetSize[] | undefined) ?? ['small', 'medium'];
    const defaultSize = f.defaultSize && sizes.includes(f.defaultSize as WidgetSize) ? f.defaultSize : sizes[0];
    const visibleToUserIds = (await this.cleanUserIds(viewer, input.visibleToUserIds)) || [];
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(customWidgets)
        .values({
          organizationId: viewer.organizationId,
          name: f.name!,
          description: f.description ?? null,
          icon: f.icon ?? null,
          color: f.color ?? 'navy',
          html,
          sizes,
          defaultSize,
          tools: f.tools ?? [],
          prompt: f.prompt ?? null,
          status: f.status ?? 'draft',
          visibleToRoles: f.visibleToRoles ?? [],
          visibleToUserIds,
          sourceDashboardId: input.sourceDashboardId ?? null,
          sourceKey: input.sourceKey ?? null,
          version: 1,
          createdByUserId: viewer.userId,
          updatedByUserId: viewer.userId,
        })
        .returning();
      await tx.insert(customWidgetVersions).values({
        widgetId: row.id,
        version: 1,
        html,
        sizes,
        tools: row.tools,
        prompt: row.prompt,
        note: input.note?.trim().slice(0, 255) || 'Created',
        createdByUserId: viewer.userId,
      });
      return { ...this.summary(row), html: row.html, prompt: row.prompt };
    });
  }

  async update(viewer: WidgetViewer, id: string, input: WidgetInput) {
    this.assertManage(viewer);
    const current = await this.findRow(viewer, id);
    const patch: Partial<typeof customWidgets.$inferInsert> = {
      ...this.fields(input),
      updatedAt: new Date(),
      updatedByUserId: viewer.userId,
    };
    if (input.visibleToUserIds !== undefined)
      patch.visibleToUserIds = await this.cleanUserIds(viewer, input.visibleToUserIds);
    const sizes = (patch.sizes as WidgetSize[] | undefined) ?? (current.sizes as WidgetSize[]);
    const def = (patch.defaultSize as WidgetSize | undefined) ?? (current.defaultSize as WidgetSize);
    if (!sizes.includes(def)) patch.defaultSize = sizes[0];
    if (input.html !== undefined) this.assertHtml(input.html);
    const htmlChanged = input.html !== undefined && input.html !== current.html;

    return this.db.transaction(async (tx) => {
      if (htmlChanged) {
        const next = current.version + 1;
        patch.html = input.html;
        patch.version = next;
        await tx.insert(customWidgetVersions).values({
          widgetId: id,
          version: next,
          html: input.html!,
          sizes,
          tools: (patch.tools as string[] | undefined) ?? current.tools,
          prompt: patch.prompt ?? current.prompt,
          note: input.note?.trim().slice(0, 255) || null,
          createdByUserId: viewer.userId,
        });
        await tx
          .delete(customWidgetVersions)
          .where(and(eq(customWidgetVersions.widgetId, id), lt(customWidgetVersions.version, next - MAX_VERSIONS + 1)));
      } else {
        delete patch.html;
      }
      const [row] = await tx.update(customWidgets).set(patch).where(eq(customWidgets.id, id)).returning();
      return { ...this.summary(row), html: row.html, prompt: row.prompt };
    });
  }

  async remove(viewer: WidgetViewer, id: string) {
    this.assertManage(viewer);
    await this.findRow(viewer, id);
    await this.db
      .update(customWidgets)
      .set({ deletedAt: new Date(), updatedByUserId: viewer.userId })
      .where(eq(customWidgets.id, id));
    return { ok: true };
  }

  async listVersions(viewer: WidgetViewer, id: string) {
    this.assertManage(viewer);
    await this.findRow(viewer, id);
    return this.db
      .select({
        id: customWidgetVersions.id,
        version: customWidgetVersions.version,
        note: customWidgetVersions.note,
        prompt: customWidgetVersions.prompt,
        sizes: customWidgetVersions.sizes,
        sizeBytes: sql<number>`octet_length(${customWidgetVersions.html})`,
        createdAt: customWidgetVersions.createdAt,
        createdByName: users.name,
      })
      .from(customWidgetVersions)
      .leftJoin(users, eq(users.id, customWidgetVersions.createdByUserId))
      .where(eq(customWidgetVersions.widgetId, id))
      .orderBy(desc(customWidgetVersions.version));
  }

  async getVersion(viewer: WidgetViewer, id: string, version: number) {
    this.assertManage(viewer);
    await this.findRow(viewer, id);
    const [row] = await this.db
      .select()
      .from(customWidgetVersions)
      .where(and(eq(customWidgetVersions.widgetId, id), eq(customWidgetVersions.version, version)))
      .limit(1);
    if (!row) throw new NotFoundException('Version not found');
    return row;
  }

  /** Brings an old version back as a new version (history is never rewritten). */
  async restoreVersion(viewer: WidgetViewer, id: string, version: number) {
    const old = await this.getVersion(viewer, id, version);
    return this.update(viewer, id, {
      html: old.html,
      ...(old.sizes ? { sizes: old.sizes } : {}),
      ...(old.tools ? { tools: old.tools } : {}),
      note: `Restored v${version}`,
    });
  }

  async publish(viewer: WidgetViewer, id: string, published = true) {
    return this.update(viewer, id, { status: published ? 'published' : 'draft' });
  }

  // ------------------------------------------------------------------ AI

  private async ask(viewer: WidgetViewer, system: string, prompt: string): Promise<string> {
    if (!this.aiCore) throw new BadRequestException('AI is not available here');
    const res = await this.aiCore.generateForService(viewer.organizationId, AI_OP, prompt, system, {
      forceJson: true,
      userId: viewer.userId,
      timeoutMs: 120_000,
    });
    return res.text;
  }

  /** Writes one widget from plain words (no save). `current` = the widget being changed. */
  async draftFromPrompt(
    viewer: WidgetViewer,
    prompt: string,
    current?: { html: string; name: string; sizes: string[]; tools: string[] },
  ): Promise<WidgetSpec> {
    this.assertManage(viewer);
    const words = String(prompt || '').trim();
    if (!words) throw new BadRequestException('Describe the widget first');
    const catalog = toolCatalogFor(viewer.role);
    const known = new Set(catalog.map((t) => t.name));
    const tools = pickTools(`${words} ${current?.name ?? ''}`, catalog, { must: current?.tools });
    const user = current
      ? `Change this widget as asked. Keep what was not asked to change.\n\nASK: ${words}\n\nCURRENT WIDGET (name "${current.name}", sizes ${current.sizes.join(', ')}):\n${current.html.slice(0, 40_000)}`
      : `Make this widget: ${words}`;
    try {
      return parseWidgetReply(await this.ask(viewer, widgetSystemPrompt(tools), user), known);
    } catch (e) {
      if (e instanceof SyntaxError) throw new BadRequestException('The AI did not return a usable widget');
      throw e;
    }
  }

  /**
   * Generate from a prompt and save: a new draft, or (widgetId) a new version of that widget.
   * dryRun returns the spec without saving.
   */
  async generate(
    viewer: WidgetViewer,
    args: { prompt: string; widgetId?: string; dryRun?: boolean },
  ) {
    const current = args.widgetId ? await this.findRow(viewer, args.widgetId) : undefined;
    const spec = await this.draftFromPrompt(viewer, args.prompt, current);
    if (args.dryRun) return { saved: false, widget: spec };
    if (current) {
      const widget = await this.update(viewer, current.id, {
        html: spec.html,
        sizes: spec.sizes,
        defaultSize: spec.defaultSize,
        tools: spec.tools,
        prompt: args.prompt,
        note: `AI: ${args.prompt.slice(0, 200)}`,
      });
      return { saved: true, widget };
    }
    const widget = await this.create(viewer, {
      ...spec,
      prompt: args.prompt,
      status: 'draft',
      note: 'Made with AI',
    });
    return { saved: true, widget };
  }

  /**
   * "Make widgets from this dashboard": the AI picks its key numbers, lists and charts and writes
   * one widget each. Idempotent: a piece already made from this dashboard (same key) is skipped.
   * Widgets copy the dashboard's visibility, so nobody sees more than the dashboard showed them.
   */
  async fromDashboard(
    viewer: WidgetViewer,
    dashboardId: string,
    opts: { dryRun?: boolean; publish?: boolean; max?: number } = {},
  ) {
    this.assertManage(viewer);
    const dash = await this.dashboards.get(viewer, dashboardId);
    const existing = await this.db
      .select({ id: customWidgets.id, sourceKey: customWidgets.sourceKey, name: customWidgets.name })
      .from(customWidgets)
      .where(
        and(
          eq(customWidgets.organizationId, viewer.organizationId),
          eq(customWidgets.sourceDashboardId, dashboardId),
          isNull(customWidgets.deletedAt),
        ),
      );
    const catalog = toolCatalogFor(viewer.role);
    const known = new Set(catalog.map((t) => t.name));
    const used = toolsInHtml(dash.html, known);
    const tools = pickTools(`${dash.name} ${dash.description ?? ''}`, catalog, { must: used, max: 50 });
    const user = [
      `DASHBOARD "${dash.displayName ?? dash.name}"${dash.description ? ` — ${dash.description}` : ''}.`,
      used.length ? `It calls: ${used.join(', ')}.` : '',
      existing.length ? `Already made (skip these): ${existing.map((e) => e.sourceKey || e.name).join(', ')}.` : '',
      'HTML:',
      dash.html.slice(0, MAX_DASHBOARD_CHARS),
    ]
      .filter(Boolean)
      .join('\n');
    let specs: WidgetSpec[];
    try {
      specs = parseSplitReply(await this.ask(viewer, dashboardSplitPrompt(tools), user), known);
    } catch (e) {
      if (e instanceof SyntaxError) throw new BadRequestException('The AI did not return usable widgets');
      throw e;
    }
    const have = new Set(existing.map((e) => e.sourceKey).filter(Boolean));
    const fresh = specs.filter((s) => !s.key || !have.has(s.key)).slice(0, opts.max ?? specs.length);
    const skipped = specs.length - fresh.length;
    if (opts.dryRun) {
      return { dashboardId, saved: false, skipped, widgets: fresh.map(({ html, ...rest }) => ({ ...rest, htmlBytes: Buffer.byteLength(html, 'utf8') })) };
    }
    const made = [];
    for (const s of fresh) {
      made.push(
        await this.create(viewer, {
          ...s,
          prompt: `From the dashboard "${dash.name}": ${s.description || s.name}`,
          status: opts.publish ? 'published' : 'draft',
          visibleToRoles: dash.visibleToRoles ?? [],
          visibleToUserIds: dash.visibleToUserIds ?? [],
          sourceDashboardId: dashboardId,
          sourceKey: s.key ?? null,
          note: `From dashboard ${dash.name}`,
        }),
      );
    }
    return { dashboardId, saved: true, skipped, widgets: made };
  }

  // ------------------------------------------------------------- placing

  /** Adds the widget to a desk (owner / admin; desks keep their own role rules). */
  async placeOnDesk(viewer: WidgetViewer, widgetId: string, deskId: string, size?: string) {
    const w = await this.findRow(viewer, widgetId);
    const at = isWidgetSize(size) && (w.sizes as string[]).includes(size) ? size : w.defaultSize;
    const { desks } = await this.desks.listAll(viewer);
    const desk = desks.find((d) => d.id === deskId);
    if (!desk) throw new NotFoundException('Desk not found');
    const widgets = (desk.widgets || []).filter((x) => !(x.kind === 'custom' && x.widgetId === widgetId));
    widgets.push({ kind: 'custom', size: at as WidgetSize, widgetId });
    const { givenTo: _g, ...rest } = desk as typeof desk & { givenTo?: string[] };
    return this.desks.save(viewer, { ...rest, widgets });
  }

  /** Embeds the widget in a dashboard as a block (a new dashboard version). */
  async placeOnDashboard(viewer: WidgetViewer, widgetId: string, dashboardId: string, size?: string) {
    const w = await this.findRow(viewer, widgetId);
    const at = (isWidgetSize(size) && (w.sizes as string[]).includes(size) ? size : w.defaultSize) as WidgetSize;
    const dash = await this.dashboards.get(viewer, dashboardId);
    const html = insertWidgetBlock(dash.html, widgetId, at);
    await this.dashboards.update(viewer, dashboardId, { html, note: `Added widget ${w.name}` }, { keepColors: true });
    return { ok: true, dashboardId, widgetId, size: at };
  }

  // ------------------------------------------------------------- backfill

  /** Dashboards of one org with no widgets made from them yet (backfill). */
  async dashboardsWithoutWidgets(organizationId: string) {
    const rows = await this.db
      .select({ id: customDashboards.id, name: customDashboards.name })
      .from(customDashboards)
      .where(
        and(
          eq(customDashboards.organizationId, organizationId),
          isNull(customDashboards.deletedAt),
          sql`NOT EXISTS (SELECT 1 FROM custom_widgets w WHERE w.source_dashboard_id = ${customDashboards.id} AND w.deleted_at IS NULL)`,
        ),
      )
      .orderBy(asc(customDashboards.name));
    return rows;
  }

  logWarn(msg: string) {
    this.log.warn(msg);
  }
}

export { dashboardViewerFromReq as widgetViewerFromReq } from '../custom-dashboards/custom-dashboards.service.js';
