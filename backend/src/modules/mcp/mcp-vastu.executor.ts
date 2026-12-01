import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { Permission, hasEffectivePermission } from '../../core/auth/rbac/permissions.js';
import { VastuService } from '../vastu/vastu.service.js';
import { MCP_VASTU_TOOLS } from './mcp-vastu.tools.js';
import type { McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_VASTU_TOOLS.map((t) => t.name));
const FLOORS = ['ground', 'first', 'second', 'third', 'terrace', 'basement'] as const;

/** Link to open a project in the Leadhood web app. */
const projectUrl = (id: string) =>
  `${(process.env.FRONTEND_URL || 'https://ventaiq.ai').replace(/\/+$/, '')}/dashboard/vastu/${id}`;

/** Vastu Map over MCP — same service, module switch and USE_VASTU permission as the web app. */
@Injectable()
export class McpVastuExecutor {
  constructor(private readonly vastu: VastuService) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    if (!hasEffectivePermission(actor.role, actor.grantedPermissions, Permission.USE_VASTU)) {
      throw new ForbiddenException('Your role cannot use Vastu Map.');
    }
    const org = actor.organizationId;
    const str = (k: string) =>
      typeof args[k] === 'string' && (args[k] as string).trim() ? (args[k] as string).trim() : undefined;
    const num = (k: string) => (typeof args[k] === 'number' && Number.isFinite(args[k]) ? (args[k] as number) : undefined);

    switch (name) {
      case 'list_vastu_projects': {
        const page = await this.vastu.list(org, str('search'), str('cursor'));
        return {
          items: page.items.map((p) => {
            const { report: _report, ...summary } = (p.summary ?? {}) as Record<string, unknown>;
            return {
              id: p.id,
              name: p.name,
              flow: p.flow === 'build' ? 'designed house' : 'uploaded plan',
              ...summary,
              updatedAt: p.updatedAt,
              url: projectUrl(p.id),
            };
          }),
          nextCursor: page.nextCursor,
        };
      }
      case 'get_vastu_project': {
        const id = str('projectId');
        if (!id) throw new BadRequestException('projectId is required');
        const p = await this.vastu.get(org, id);
        const { report = null, ...summary } = (p.summary ?? {}) as Record<string, unknown>;
        return {
          id: p.id,
          name: p.name,
          flow: p.flow === 'build' ? 'designed house' : 'uploaded plan',
          location: p.lat != null && p.lng != null ? { lat: p.lat, lng: p.lng } : null,
          ...summary,
          report,
          ...(report ? {} : { note: 'No saved report yet: open the project once in Leadhood to build it.' }),
          updatedAt: p.updatedAt,
          url: projectUrl(p.id),
        };
      }
      case 'create_vastu_project': {
        const projectName = str('name');
        if (!projectName) throw new BadRequestException('name is required');
        const flow = str('flow') === 'build' ? 'build' : 'have';
        let lat = num('lat'), lng = num('lng'), address: string | null = null;
        const q = str('address');
        if ((lat == null || lng == null) && q) {
          const found = (await this.vastu.geocode(org, q)) as { results: { address: string; lat: number; lng: number }[] };
          const hit = found.results[0];
          if (!hit) throw new BadRequestException(`Address not found on the map: ${q}`);
          ({ lat, lng } = hit);
          address = hit.address;
        }
        const at = lat != null && lng != null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
        const p = await this.vastu.create(org, actor.userId, {
          name: projectName.slice(0, 160),
          flow,
          // The editor opens the map here with a pin; the user then taps the roof or draws the plot.
          state: at ? { flow, searchPin: at, view: { ...at, z: 19 } } : { flow },
          ...(at ?? {}),
        });
        return { id: p.id, name: p.name, flow, location: at, address, url: projectUrl(p.id) };
      }
      case 'read_vastu_plan': {
        const data = str('fileData');
        if (!data) throw new BadRequestException('fileData (base64 image) is required');
        const floor = FLOORS.find((f) => f === str('floor')) ?? 'ground';
        // The image type is read from the bytes, so a bare base64 string is fine.
        return this.vastu.readPlan(org, { imageBase64: data, floor });
      }
      default:
        return { error: `Unhandled tool: ${name}` };
    }
  }
}
