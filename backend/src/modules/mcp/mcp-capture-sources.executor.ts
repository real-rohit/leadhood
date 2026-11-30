import { BadRequestException, Injectable } from '@nestjs/common';
import { CaptureSourcesService } from '../vendors/capture-sources.service.js';
import { CaptureDatasetsService } from '../vendors/capture-datasets.service.js';
import { CaptureSchedulesService } from '../vendors/capture-schedules.service.js';
import { MCP_CAPTURE_SOURCES_TOOLS } from './mcp-capture-sources.tools.js';
import type { McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_CAPTURE_SOURCES_TOOLS.map((t) => t.name));

/** Capture recipes and data sets over MCP: same services and manager rule as /capture/sources and /capture/datasets. */
@Injectable()
export class McpCaptureSourcesExecutor {
  constructor(
    private readonly captureSources: CaptureSourcesService,
    private readonly datasets: CaptureDatasetsService,
    private readonly schedules: CaptureSchedulesService,
  ) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    const org = actor.organizationId;
    const str = (k: string) => (typeof args[k] === 'string' ? (args[k] as string).trim() : '');
    const need = (k: string) => {
      const v = str(k);
      if (!v) throw new BadRequestException(`${k} is required`);
      return v;
    };
    switch (name) {
      case 'list_capture_sources':
        return this.captureSources.list(org, actor.role);
      case 'save_capture_source':
        return this.captureSources.save(org, actor.userId, actor.role, args.recipe, str('status') || undefined);
      case 'delete_capture_source':
        return this.captureSources.remove(org, actor.role, need('key'));
      case 'test_capture_recipe':
        return this.captureSources.test(org, actor.role, {
          key: str('key') || undefined,
          recipe: args.recipe,
          url: need('url'),
          detailUrls: Array.isArray(args.detailUrls) ? (args.detailUrls as unknown[]) : undefined,
        });
      case 'extract_capture_page':
        return this.captureSources.extract(org, actor.userId, { url: need('url'), text: need('text'), site: str('site') || undefined });
      case 'propose_capture_repair':
        return this.captureSources.proposeRepair(org, actor.role, { key: need('key'), url: need('url') });
      case 'propose_capture_recipe':
        return this.captureSources.propose(org, actor.userId, actor.role, {
          want: need('want'),
          url: str('url') || undefined,
          sampleUrls: Array.isArray(args.sampleUrls) ? (args.sampleUrls as unknown[]) : undefined,
          pages: Array.isArray(args.pages) ? (args.pages as unknown[]) : undefined,
          fields: Array.isArray(args.fields) ? (args.fields as unknown[]) : undefined,
          listRecipeKey: str('listRecipeKey') || undefined,
          pagerHint: args.pagerHint && typeof args.pagerHint === 'object' ? args.pagerHint : undefined,
        });
      case 'list_capture_datasets':
        return this.datasets.list(org);
      case 'get_capture_dataset':
        return this.datasets.get(org, need('key'), { search: str('search') || undefined, offset: Number(args.offset) || 0, limit: Number(args.limit) || 50 });
      case 'save_capture_rows':
        return this.datasets.saveRows(org, actor.userId, {
          key: need('key'),
          label: str('label') || undefined,
          site: str('site') || undefined,
          url: str('url') || undefined,
          keyColumns: Array.isArray(args.keyColumns) ? (args.keyColumns as unknown[]).map(String) : undefined,
          rows: Array.isArray(args.rows) ? (args.rows as unknown[]) : [],
          detailUrls: Array.isArray(args.detailUrls) ? (args.detailUrls as unknown[]) : undefined,
        });
      case 'save_capture_detail':
        return this.datasets.saveDetail(org, {
          key: need('key'),
          items: Array.isArray(args.items) ? (args.items as unknown[]) : [],
        });
      case 'import_capture_dataset':
        return this.datasets.importToLeads(org, actor.userId, actor.role, {
          key: need('key'),
          mapping: args.mapping && typeof args.mapping === 'object' ? (args.mapping as Record<string, unknown>) : {},
          tags: Array.isArray(args.tags) ? (args.tags as unknown[]).map(String) : undefined,
          extraColumns: Array.isArray(args.extraColumns) ? (args.extraColumns as unknown[]).map(String) : undefined,
          dryRun: args.dryRun === true,
          limit: Number(args.limit) || undefined,
        });
      case 'delete_capture_dataset':
        return this.datasets.remove(org, actor.role, need('key'));
      case 'list_capture_schedules':
        return this.schedules.list(org);
      case 'save_capture_schedule': {
        // Only the fields sent change: never pass undefined keys over the saved schedule.
        const fields = ['id', 'name', 'kind', 'recipeKey', 'datasetKey', 'urls', 'maxPages', 'via', 'every', 'atTime', 'everyHours', 'userId', 'active'] as const;
        const input = Object.fromEntries(fields.filter((k) => args[k] !== undefined).map((k) => [k, args[k]]));
        return this.schedules.save(org, actor.userId, actor.role, input, { fromWeb: false });
      }
      case 'pause_capture_schedule':
        return this.schedules.setPaused(org, actor.role, need('id'), args.paused !== false);
      case 'delete_capture_schedule':
        return this.schedules.remove(org, actor.role, need('id'));
      case 'run_capture_schedule_now':
        return this.schedules.runNow(org, actor.role, need('id'));
      case 'list_capture_schedule_runs':
        return this.schedules.runs(org, { scheduleId: str('scheduleId') || undefined, days: Number(args.days) || undefined, limit: Number(args.limit) || undefined });
      case 'get_capture_schedule_settings':
        return this.schedules.getSettings(org);
      case 'update_capture_schedule_settings': {
        const patch = Object.fromEntries(['scheduleOn', 'quietHours', 'pagesPerSitePerDay'].filter((k) => args[k] !== undefined).map((k) => [k, args[k]]));
        return this.schedules.updateSettings(org, actor.role, patch);
      }
      default:
        return { error: `Unhandled tool: ${name}` };
    }
  }
}
