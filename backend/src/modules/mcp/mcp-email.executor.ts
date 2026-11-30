import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { users } from '../../core/database/schema/users.js';
import {
  EmailAdminService,
  canManageOrgMail,
  type EmailActor,
} from '../email/services/email-admin.service.js';
import { MailboxService } from '../email/services/mailbox.service.js';
import { EmailInboundService } from '../email/services/email-inbound.service.js';
import { EmailComposeService } from '../email/services/email-compose.service.js';
import { EmailForwardingService } from '../email/services/email-forwarding.service.js';
import { EmailDeliverabilityService } from '../email/services/email-deliverability.service.js';
import { forwardingGuides } from '../email/utils/forwarding-guides.util.js';
import { MCP_EMAIL_TOOLS } from './mcp-email.tools.js';
import { requireConfirm, type McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_EMAIL_TOOLS.map((t) => t.name));

/** Email over MCP — the same services (and permission checks) as the web pages. */
@Injectable()
export class McpEmailExecutor {
  constructor(
    private readonly database: DatabaseService,
    private readonly admin: EmailAdminService,
    private readonly mailbox: MailboxService,
    private readonly inbound: EmailInboundService,
    private readonly compose: EmailComposeService,
    private readonly forwarding: EmailForwardingService,
    private readonly deliverability: EmailDeliverabilityService,
  ) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    const a = await this.emailActor(actor);
    const str = (k: string) =>
      typeof args[k] === 'string' && args[k].trim()
        ? args[k].trim()
        : undefined;
    const text = (k: string) => (typeof args[k] === 'string' ? args[k] : '');
    const bool = (k: string) =>
      typeof args[k] === 'boolean' ? args[k] : undefined;
    const list = (k: string) =>
      Array.isArray(args[k])
        ? (args[k] as unknown[]).map(String)
        : str(k)
          ? [str(k)!]
          : [];
    const addressInput = () => {
      const out: Record<string, unknown> = {};
      for (const k of [
        'address',
        'username',
        'domain',
        'organizationId',
        'displayName',
        'userId',
        'forwardTo',
        'aiMode',
        'assignedUserId',
        'signature',
      ]) {
        if (args[k] !== undefined) out[k] = args[k] === '' ? null : args[k];
      }
      for (const k of [
        'createLeads',
        'mailboxEnabled',
        'forwardEnabled',
        'adminOnly',
        'active',
      ]) {
        if (bool(k) !== undefined) out[k] = bool(k);
      }
      return out as any;
    };

    switch (name) {
      case 'list_email_addresses':
        return this.admin.listAddresses(a, str('organizationId'));
      case 'create_email_address':
        return this.admin.createAddress(a, addressInput());
      case 'update_email_address':
        return this.admin.updateAddress(a, str('addressId')!, addressInput());
      case 'delete_email_domain':
        requireConfirm(args, 'delete_email_domain');
        return this.admin.deleteDomain(a, str('domainId')!);
      case 'get_my_mailbox':
        return {
          mailbox: await this.admin.getUserMailbox(
            actor.userId,
            actor.organizationId,
          ),
        };
      case 'dismiss_forwarding_confirmation':
        return this.forwarding.dismissConfirmation(a, str('forwardingId')!);
      case 'delete_mailbox_message':
        requireConfirm(args, 'delete_mailbox_message');
        return this.mailbox.deleteMessage(a, str('messageId')!);
      case 'delete_email_address':
        requireConfirm(args, 'delete_email_address');
        return this.admin.deleteAddress(a, str('addressId')!);
      case 'get_user_emails':
        return this.admin.getUserEmails(a, str('userId')!);
      case 'set_user_emails':
        return this.admin.setUserEmails(a, str('userId')!, {
          email: str('email'),
          ventaiqUsername: str('ventaiqUsername'),
          organizationId: str('organizationId'),
        });
      case 'list_forwarding_addresses':
        return this.forwarding.listForwards(a, str('organizationId'));
      case 'create_forwarding_address':
        return this.forwarding.createForward(a, {
          organizationId: str('organizationId'),
          userId: str('userId') || null,
          sourceAddress: str('sourceAddress') || null,
          displayName: str('displayName') || null,
          assignedUserId: str('assignedUserId') || null,
          aiMode: str('aiMode') as any,
          createLeads: bool('createLeads'),
        });
      case 'update_forwarding_address': {
        const patch: Record<string, unknown> = {};
        for (const k of [
          'sourceAddress',
          'displayName',
          'assignedUserId',
          'userId',
          'aiMode',
        ]) {
          if (args[k] !== undefined) patch[k] = args[k] === '' ? null : args[k];
        }
        for (const k of ['createLeads', 'active'])
          if (bool(k) !== undefined) patch[k] = bool(k);
        return this.forwarding.updateForward(a, str('forwardId')!, patch);
      }
      case 'delete_forwarding_address':
        requireConfirm(args, 'delete_forwarding_address');
        return this.forwarding.deleteForward(a, str('forwardId')!);
      case 'get_forwarding_guide':
        return forwardingGuides(str('address') || 'your-forwarding-address');
      case 'list_send_domains':
        return this.forwarding.listSendDomains(a, str('organizationId'));
      case 'add_send_domain':
        return this.forwarding.addSendDomain(a, {
          domain: str('domain') || '',
          organizationId: str('organizationId'),
        });
      case 'verify_send_domain':
        return this.forwarding.verifySendDomain(a, str('domainId')!);
      case 'delete_send_domain':
        requireConfirm(args, 'delete_send_domain');
        return this.forwarding.deleteSendDomain(a, str('domainId')!);
      case 'list_email_suppressions':
        return this.deliverability.listSuppressions(a, {
          organizationId: str('organizationId'),
          search: str('search'),
          reason: str('reason'),
          page: typeof args.page === 'number' ? args.page : undefined,
          limit: typeof args.limit === 'number' ? args.limit : undefined,
        });
      case 'add_email_suppression':
        return this.deliverability.addSuppression(a, {
          address: str('address') || '',
          detail: str('detail'),
          organizationId: str('organizationId'),
        });
      case 'remove_email_suppression':
        requireConfirm(args, 'remove_email_suppression');
        return this.deliverability.removeSuppression(a, str('suppressionId')!);
      case 'sync_email_domain_ses':
        return this.admin.syncDomainSes(a, str('domainId')!);
      case 'list_email_domains':
        return this.admin.listDomains(a);
      case 'create_email_domain':
        return this.admin.createDomain(a, {
          domain: str('domain')!,
          organizationId: str('organizationId') || null,
        });
      case 'update_email_domain':
        return this.admin.updateDomain(a, str('domainId')!, {
          active: bool('active'),
          relayUrl:
            args.relayUrl === undefined ? undefined : str('relayUrl') || null,
          relayMode: str('relayMode') as 'fallback' | 'always' | undefined,
          rotateDkim: bool('rotateDkim'),
        });
      case 'get_email_dns_records':
        return this.admin.dnsRecords(a, str('domainId')!);
      case 'list_mailboxes':
        return this.mailbox.listMailboxes(a);
      case 'list_mailbox_messages':
        return this.mailbox.listMessages(a, str('addressId')!, {
          folder: str('folder'),
          search: str('search'),
          page: typeof args.page === 'number' ? args.page : undefined,
          limit: typeof args.limit === 'number' ? args.limit : undefined,
        });
      case 'get_mailbox_message':
        return this.mailbox.getMessage(a, str('messageId')!);
      case 'send_mailbox_email':
        return this.mailbox.send(a, str('addressId')!, {
          to: list('to'),
          cc: list('cc'),
          subject: str('subject'),
          text: text('text'),
          replyToMessageId: str('replyToMessageId'),
        });
      case 'update_mailbox_message':
        return this.mailbox.updateMessage(a, str('messageId')!, {
          folder: str('folder'),
          read: bool('read'),
        });
      case 'send_email':
        return this.compose.composeToLead(a, {
          leadId: str('leadId'),
          to: str('to'),
          subject: text('subject'),
          text: text('text'),
          fromAddressId: str('fromAddressId'),
        });
      case 'list_email_inbound_logs':
        return this.admin.listInboundLogs(a, {
          organizationId: str('organizationId'),
          status: str('status'),
          limit: typeof args.limit === 'number' ? args.limit : undefined,
        });
      case 'release_spam_email': {
        if (
          !a.isSuperAdmin &&
          (!a.organizationId || !canManageOrgMail(a, a.organizationId))
        ) {
          throw new ForbiddenException(
            'Only the org owner or a super admin can release spam.',
          );
        }
        try {
          return await this.inbound.releaseSpam(
            a.isSuperAdmin ? null : a.organizationId,
            str('logId')!,
          );
        } catch (err: any) {
          throw new BadRequestException(err?.message || String(err));
        }
      }
      default:
        throw new ForbiddenException(`Unknown email tool ${name}`);
    }
  }

  /** Same actor shape as the web: super admin comes from the user row, not the org role. */
  private async emailActor(actor: McpActor): Promise<EmailActor> {
    const [u] = await this.database.db
      .select({ isSuperAdmin: users.isSuperAdmin })
      .from(users)
      .where(eq(users.id, actor.userId))
      .limit(1);
    return {
      userId: actor.userId,
      organizationId: actor.organizationId,
      role: actor.role,
      isSuperAdmin:
        Boolean(u?.isSuperAdmin) ||
        (actor.role || '').toLowerCase() === 'super_admin',
    };
  }
}
