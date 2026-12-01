import { MCP_FLOW_PROMPTS } from './flow-building-guide.js';
import { Injectable, Optional } from '@nestjs/common';
import { randomUUID } from 'crypto';
import {
  MCP_PROTOCOL_VERSION,
  MCP_SUPPORTED_PROTOCOL_VERSIONS,
} from './mcp.constants.js';
import { McpExecutorService } from './mcp-executor.service.js';
import { McpAuthService, type McpOrganization } from './mcp-auth.service.js';
import {
  jsonToolResult,
  errorToolResult,
  type McpActor,
} from './mcp-tool.util.js';
import { listMcpToolsForActor } from './mcp-tools.list.js';
import { MCP_TOOLS } from './mcp-tools.catalog.js';
import { PlatformAccessLogService } from '../platform-control/platform-access-log.service.js';
import {
  FIND_TOOLS_TOOL,
  USE_TOOL_TOOL,
  compactToolList,
  searchTools,
  usesCompactTools,
} from './mcp-compact-tools.js';

const LIST_ORGANIZATIONS_TOOL = 'list_organizations';

type JsonRpc = {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
};

@Injectable()
export class McpProtocolService {
  constructor(
    private readonly executor: McpExecutorService,
    private readonly auth: McpAuthService,
    @Optional() private readonly accessLog?: PlatformAccessLogService,
  ) {}

  toolsForActor(actor: McpActor) {
    return listMcpToolsForActor(actor);
  }

  async handle(
    body: JsonRpc | JsonRpc[],
    actor: McpActor,
    sessionId?: string,
  ): Promise<{ sessionId: string; payload: unknown }> {
    const sid = sessionId || randomUUID();
    if (Array.isArray(body)) {
      const results = [];
      for (const item of body) {
        results.push(await this.dispatch(item, actor));
      }
      return { sessionId: sid, payload: results };
    }
    const result = await this.dispatch(body, actor);
    return { sessionId: sid, payload: result };
  }

  private async dispatch(msg: JsonRpc, actor: McpActor) {
    const id = msg.id ?? null;
    const method = msg.method || '';
    if (
      method === 'notifications/initialized' ||
      method.startsWith('notifications/')
    ) {
      return null;
    }
    try {
      if (method === 'initialize') {
        const requested = String(msg.params?.protocolVersion || '');
        const protocolVersion = (
          MCP_SUPPORTED_PROTOCOL_VERSIONS as readonly string[]
        ).includes(requested)
          ? requested
          : MCP_PROTOCOL_VERSION;
        return {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion,
            capabilities: { tools: { listChanged: true }, prompts: {} },
            serverInfo: {
              name: 'ventaiq-live-connect',
              version: '1.3.5',
            },
            instructions:
              'Leadhood MCP. Call list_whatsapp_groups to read the WhatsApp groups of the group number, then get_whatsapp_group_messages for chat history and get_whatsapp_group_message_image to look at a photo (slips, bills, registers). Call list_capabilities for the full tool map. ' +
              'Business flows (orders, complaints, production, approvals): every flow is forms + a chain built from generic pieces. Call get_flow_building_guide first; build a whole flow in one call with preview_flow_blueprint → show the owner → apply_flow_blueprint (confirm=true); ready ones via list_chain_starters / get_chain_starter_blueprint. Track items with get_chain_records. ' +
              'Lead assignment: to send certain leads to certain agents automatically (by source, phone country, city, lead type, budget, time, on new lead or on escalation) use Lead Routing Rules (list_routing_rules → preview_routing_rule → create_routing_rule → test_routing_rule). They act instantly; never create scheduled tasks or loops that reassign leads later. ' +
              'Products: create_product makes a product with its details (metadata) and photos in one call; update_product changes any field (metadata merges, null removes a key); delete_product needs confirm=true. ' +
              'Photos: give a public fileUrl or base64 fileData — both are stored as files, links/base64 are never saved. Photos without kind are product photos (first = cover, used for photo search); other photo types are only the ones get_product_media_settings returns (never invent an industry or type). ' +
              'Several organizations: if list_organizations is available, this one connection works in all of them. Call it first, then pass organization (name or id) on every tool call; without it a call uses the default organization. For a question about all organizations, call the tool once per organization. ' +
              'Find products needing photos with list_products_missing_media. If the org allows AI photos, owner/admin can make them with generate_product_media (several types and scenes in one call; dryRun first and confirm the count/cost with the user; a few credits per photo on the default model, about three times more on Pro: the dryRun gives the exact estimate in credits) and follow it with get_product_media_generation_status. Several Leadhood tools may be deferred in your client: load them by name before saying a tool is missing.',
          },
        };
      }
      if (method === 'ping') {
        return { jsonrpc: '2.0', id, result: {} };
      }
      if (method === 'tools/list') {
        const orgs = await this.auth.accessibleOrganizations(actor);
        // Super Admin reach can mean every tenant: only the user's own orgs widen the list.
        const visible = await this.executor.visibleTools(
          actor,
          orgs.filter((o) => !o.viaSuperAdmin).map((o) => o.id),
        );
        // ChatGPT gives up on a ~1.5 MB tools/list: it gets the core tools + find_tools / use_tool.
        const tools =
          usesCompactTools(actor) || (await this.executor.wantsCompactTools?.(actor))
            ? compactToolList(visible)
            : visible;
        return {
          jsonrpc: '2.0',
          id,
          result: {
            tools:
              orgs.length > 1 ? withOrganizationArgument(tools, orgs) : tools,
          },
        };
      }
      if (method === 'tools/call') {
        let name = String(msg.params?.name || '');
        let { organization, ...args } = (msg.params?.arguments ||
          {}) as Record<string, unknown>;
        // use_tool { name, arguments } runs that tool exactly as if it were called directly.
        if (name === USE_TOOL_TOOL) {
          const raw = args.arguments;
          const inner =
            raw && typeof raw === 'object' && !Array.isArray(raw)
              ? (raw as Record<string, unknown>)
              : {};
          const { organization: innerOrg, ...innerArgs } = inner;
          name = String(args.name || '').trim();
          organization = organization ?? innerOrg;
          args = innerArgs;
          if (!name || name === USE_TOOL_TOOL || name === FIND_TOOLS_TOOL) {
            return {
              jsonrpc: '2.0',
              id,
              result: errorToolResult(
                'Give the tool name to run (find it with find_tools).',
              ),
            };
          }
        }
        if (name === LIST_ORGANIZATIONS_TOOL) {
          const orgs = await this.auth.accessibleOrganizations(actor);
          return {
            jsonrpc: '2.0',
            id,
            result: jsonToolResult({
              organizations: orgs.map(({ permissions: _p, ...o }) => o),
              hint: 'Pass organization (name or id) on any tool call to act in that organization.',
            }),
          };
        }
        let target: McpActor;
        try {
          target = await this.auth.actorForOrganization(actor, organization);
        } catch (err: any) {
          return { jsonrpc: '2.0', id, result: errorToolResult(err?.message) };
        }
        if (name === FIND_TOOLS_TOOL) {
          const visible = await this.executor.visibleTools(target);
          const found = searchTools(
            visible,
            String(args.query || ''),
            Number(args.limit) || 10,
          );
          return {
            jsonrpc: '2.0',
            id,
            result: jsonToolResult({
              tools: found.map((t) => ({
                name: t.name,
                description: t.description,
                inputSchema: t.inputSchema,
              })),
              hint: found.length
                ? 'Call one of these by its name, or with use_tool { name, arguments }. Pass organization too when you work in another organization.'
                : 'No tool matched. Try other words, or call list_capabilities for the full map.',
            }),
          };
        }
        // An outside AI on a Live Connect key (super_admin when it reaches the org as Super Admin).
        const result = await this.executor.call(
          {
            ...target,
            kind:
              target.kind ?? (target.viaSuperAdmin ? 'super_admin' : 'mcp_key'),
          },
          name,
          args,
        );
        // A change made in an org through Super Admin reach goes into that org's Leadhood access log.
        if (
          target.viaSuperAdmin &&
          !MCP_TOOLS.find((t) => t.name === name)?.annotations?.readOnlyHint
        ) {
          void this.accessLog?.record({
            organizationId: target.organizationId,
            actorUserId: target.userId,
            channel: 'mcp',
            action: name,
            success: !(result as { isError?: boolean })?.isError,
            metadata: { keys: Object.keys(args).slice(0, 20) },
          });
        }
        return { jsonrpc: '2.0', id, result };
      }
      if (method === 'resources/list') {
        return { jsonrpc: '2.0', id, result: { resources: [] } };
      }
      if (method === 'prompts/list') {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            prompts: MCP_FLOW_PROMPTS.map(
              ({ name, description, arguments: a }) => ({
                name,
                description,
                arguments: a,
              }),
            ),
          },
        };
      }
      if (method === 'prompts/get') {
        const p = MCP_FLOW_PROMPTS.find(
          (x) => x.name === String(msg.params?.name || ''),
        );
        if (!p) {
          return {
            jsonrpc: '2.0',
            id,
            error: { code: -32602, message: 'Unknown prompt' },
          };
        }
        const args = (msg.params?.arguments || {}) as Record<string, string>;
        return {
          jsonrpc: '2.0',
          id,
          result: {
            description: p.description,
            messages: [
              { role: 'user', content: { type: 'text', text: p.text(args) } },
            ],
          },
        };
      }
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Method not found: ${method}` },
      };
    } catch (err: any) {
      return {
        jsonrpc: '2.0',
        id,
        error: {
          code: -32000,
          message: err?.message || 'MCP error',
        },
      };
    }
  }
}

/**
 * A connection that reaches several orgs: every tool takes an optional
 * `organization`, plus a tool that lists them. Stateless, so it works the same
 * in Claude, ChatGPT and any other client, with any number of orgs.
 */
function withOrganizationArgument(
  tools: Array<{ name: string; description?: string; inputSchema?: any }>,
  orgs: McpOrganization[],
) {
  const fallback = orgs.find((o) => o.isDefault) ?? orgs[0];
  const organizationArg = {
    type: 'string',
    description:
      `Organization to act in (name or id from list_organizations)` +
      (orgs.length <= 25 ? `: ${orgs.map((o) => o.name).join(', ')}` : '') +
      `. Default: ${fallback.name}.`,
  };
  return [
    {
      name: LIST_ORGANIZATIONS_TOOL,
      description:
        'Organizations this connection can work in (name, id, your role, which is the default). Pass one as organization on other tools.',
      inputSchema: { type: 'object', properties: {} },
      annotations: { readOnlyHint: true },
    },
    ...tools.map((t) => {
      const schema = t.inputSchema || { type: 'object', properties: {} };
      return {
        ...t,
        inputSchema: {
          ...schema,
          properties: {
            ...(schema.properties || {}),
            organization: organizationArg,
          },
        },
      };
    }),
  ];
}
