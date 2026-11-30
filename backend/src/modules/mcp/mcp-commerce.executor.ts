import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { Permission, hasEffectivePermission } from '../../core/auth/rbac/permissions.js';
import { LeadCartsService, type CartItemInput } from '../commerce/lead-carts.service.js';
import { WhatsappCommerceService } from '../commerce/whatsapp-commerce.service.js';
import { MCP_COMMERCE_TOOLS } from './mcp-commerce.tools.js';
import type { McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_COMMERCE_TOOLS.map((t) => t.name));

/** Same permission each app route requires (commerce.controller.ts). */
const PERMISSIONS: Record<string, Permission> = {
  get_whatsapp_commerce: Permission.READ_INBOX,
  update_whatsapp_commerce: Permission.MANAGE_SETTINGS,
  send_catalog_message: Permission.WRITE_INBOX,
  list_lead_carts: Permission.MANAGE_LEADS,
  get_lead_cart: Permission.MANAGE_LEADS,
  create_lead_cart: Permission.MANAGE_LEADS,
  update_lead_cart: Permission.MANAGE_LEADS,
  convert_cart_to_proforma: Permission.MANAGE_LEADS,
};

@Injectable()
export class McpCommerceExecutor {
  constructor(
    private readonly whatsapp: WhatsappCommerceService,
    private readonly carts: LeadCartsService,
  ) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    const needs = PERMISSIONS[name];
    if (needs && actor.role !== 'owner' && !hasEffectivePermission(actor.role, actor.grantedPermissions, needs)) {
      throw new ForbiddenException(`Your role (${actor.role}) cannot do this in Leadhood either`);
    }
    const org = actor.organizationId;
    const who = { userId: actor.userId, role: actor.role };
    const str = (k: string) =>
      typeof args[k] === 'string' && (args[k] as string).trim() ? (args[k] as string).trim() : undefined;
    const need = (k: string) => {
      const v = str(k);
      if (!v) throw new BadRequestException(`${k} is required`);
      return v;
    };
    const bool = (k: string) => (typeof args[k] === 'boolean' ? (args[k] as boolean) : undefined);
    const items = () => (Array.isArray(args.items) ? (args.items as CartItemInput[]) : undefined);

    switch (name) {
      case 'get_whatsapp_commerce': {
        const status = await this.whatsapp.status(org);
        const conversationId = str('conversationId');
        return conversationId
          ? { ...status, chat: await this.whatsapp.availability(org, conversationId) }
          : status;
      }
      case 'update_whatsapp_commerce':
        if (typeof args.connect !== 'boolean') throw new BadRequestException('connect is required (true or false)');
        return args.connect
          ? this.whatsapp.connect(org, need('instanceId'), { cartEnabled: bool('cartEnabled'), catalogVisible: bool('catalogVisible') })
          : this.whatsapp.disconnect(org, need('instanceId'));
      case 'send_catalog_message':
        return this.whatsapp.send(
          org,
          actor.userId,
          {
            conversationId: need('conversationId'),
            productIds: Array.isArray(args.productIds) ? args.productIds.map(String) : [],
            catalog: args.catalog === true,
            body: str('body'),
            header: str('header'),
            footer: str('footer'),
          },
          who,
        );
      case 'list_lead_carts':
        return this.carts.list(org, who, { leadId: str('leadId'), status: str('status'), limit: Number(args.limit) });
      case 'get_lead_cart':
        return this.carts.get(org, need('cartId'), who);
      case 'create_lead_cart':
        return this.carts.createManual(org, who, { leadId: need('leadId'), items: items() || [], note: str('note') });
      case 'update_lead_cart':
        return this.carts.update(org, need('cartId'), who, {
          ...(items() ? { items: items() } : {}),
          ...(typeof args.note === 'string' ? { note: args.note } : {}),
          ...(str('status') ? { status: str('status') } : {}),
        });
      case 'convert_cart_to_proforma':
        return this.carts.convertToProforma(org, need('cartId'), who, { templateId: str('templateId') });
      default:
        throw new BadRequestException(`Unknown tool ${name}`);
    }
  }
}
