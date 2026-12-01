/**
 * Email tools — addresses / mailboxes / domains / the Mail page / email chats.
 * Dispatched by McpEmailExecutor (mcp-email.executor.ts); same services and
 * permission rules as the web (Settings → Email, Mail page, super admin).
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string) => ({ type: 'string', description });
const B = (description: string) => ({ type: 'boolean', description });
const N = (description: string) => ({ type: 'number', description });
const A = (description: string) => ({
  type: 'array',
  description,
  items: { type: 'string' },
});
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
});
const READ = {
  openWorldHint: false,
  readOnlyHint: true,
  destructiveHint: false,
};
const WRITE = {
  openWorldHint: false,
  readOnlyHint: false,
  destructiveHint: false,
};
const SEND = {
  openWorldHint: true,
  readOnlyHint: false,
  destructiveHint: false,
};
const DESTRUCTIVE = {
  openWorldHint: false,
  readOnlyHint: false,
  destructiveHint: true,
};

const tool = (
  name: string,
  scope: string,
  description: string,
  inputSchema: Record<string, unknown>,
  annotations: Record<string, boolean>,
): McpToolDef => ({ name, scope, description, inputSchema, annotations });

const ADDRESS_FIELDS = {
  displayName: S('Name shown as the sender, e.g. "Stone Expert Sales"'),
  userId: S(
    "Member user id (list_team) when this is that member's own mailbox; omit for a shared org address like sales@",
  ),
  createLeads: B(
    'Mail to this address becomes a Leadhood inbox chat / lead. Default: true for org addresses, false for member mailboxes (owner only)',
  ),
  mailboxEnabled: B('Keep mail in the Mail page mailbox (default true)'),
  forwardTo: S(
    'Outside address that gets a copy of every mail (member mailbox: their personal email by default)',
  ),
  forwardEnabled: B(
    'Forwarding on/off (the member may change this for their own mailbox)',
  ),
  aiMode: S(
    'AI on email chats from this address: active | passive | disabled (owner only)',
  ),
  assignedUserId: S(
    'Agent who gets new email leads from this address (owner only)',
  ),
  signature: S('Plain-text signature added under every mail'),
  active: B('Switch the address off without deleting it (owner only)'),
  adminOnly: B(
    'Super admin only: official Leadhood box (support@, billing@…) that only super admins see and open; never makes leads',
  ),
};

export const MCP_EMAIL_TOOLS: McpToolDef[] = [
  tool(
    'list_forwarding_addresses',
    'settings.read',
    'Forwarding addresses (<org>-<8 hex>@ventaiq.si) the org forwards its own mailboxes to, with status: waiting (no mail yet), confirm (provider confirmation code/link pending), connected (mail arriving). Owner sees all; a member sees their own.',
    obj({ organizationId: S('Super admin only') }),
    READ,
  ),
  tool(
    'create_forwarding_address',
    'settings.write',
    "Get a forwarding address. Team address (owner) or a member's own (userId = that member; a member may make their own). Then set a forward in Gmail / Google Workspace / Hostinger / Zoho to it — see get_forwarding_guide.",
    obj({
      sourceAddress: S(
        'The mailbox that will forward here, e.g. sales@theirdomain.com (treated as "us", used as the sender when its domain is verified)',
      ),
      userId: S('Member whose own mailbox this is; omit for a team address'),
      displayName: S('Sender name, e.g. "Stone Expert Sales"'),
      assignedUserId: S(
        'Team address: agent who gets new leads (else routing rules)',
      ),
      aiMode: S('active | passive | disabled'),
      createLeads: B('Mail becomes chats + leads (default true)'),
      organizationId: S('Super admin only'),
    }),
    WRITE,
  ),
  tool(
    'update_forwarding_address',
    'settings.write',
    'Change a forwarding address: source mailbox, sender name, AI, lead routing (owner), on/off.',
    obj(
      {
        forwardId: S('From list_forwarding_addresses'),
        sourceAddress: S('Their mailbox'),
        displayName: S('Sender name'),
        assignedUserId: S('Agent for new leads (owner)'),
        userId: S('Member it belongs to (owner)'),
        aiMode: S('active | passive | disabled'),
        createLeads: B('Make leads'),
        active: B('On/off'),
      },
      ['forwardId'],
    ),
    WRITE,
  ),
  tool(
    'delete_forwarding_address',
    'settings.write',
    'Delete a forwarding address (mail forwarded to it afterwards bounces). Chats stay. Needs confirm=true.',
    obj(
      {
        forwardId: S('From list_forwarding_addresses'),
        confirm: B('Must be true'),
      },
      ['forwardId', 'confirm'],
    ),
    DESTRUCTIVE,
  ),
  tool(
    'get_forwarding_guide',
    'settings.read',
    'Step-by-step forward setup for Gmail, Google Workspace, Hostinger, Zoho and others, filled in with the forwarding address.',
    obj({ address: S('The forwarding address') }, ['address']),
    READ,
  ),
  tool(
    'list_send_domains',
    'settings.read',
    'Domains the org can send as (sales@theirdomain.com), several per org. Each has: verified, sendMode (ses | direct | relay | log), ses (Amazon SES identity state: off | not_created | pending | verified | failed | error, with DKIM and MAIL FROM status), lastCheck (spf, dkim, dmarc, mailFrom, detail), the DNS records to add (required ones first) and 30-day stats (sent, bounces, complaints, bounceRate, complaintRate in %). Owner only.',
    obj({ organizationId: S('Super admin only') }),
    READ,
  ),
  tool(
    'add_send_domain',
    'settings.write',
    'Owner: start "send as your own domain" (an org may have several). Registers it with Amazon SES when SES is on and returns the DNS records to add at their DNS host (DKIM, SPF include or the SES bounce MX + SPF pair, DMARC); then verify_send_domain.',
    obj(
      {
        domain: S('e.g. stoneexpert.in'),
        organizationId: S('Super admin only'),
      },
      ['domain'],
    ),
    WRITE,
  ),
  tool(
    'verify_send_domain',
    'settings.write',
    "Owner: check again now: the domain's DNS (DKIM, SPF / SES MAIL FROM, DMARC) and its Amazon SES status. Verified → mail goes out from their own address. Returns the same shape as list_send_domains.",
    obj({ domainId: S('From list_send_domains') }, ['domainId']),
    WRITE,
  ),
  tool(
    'delete_send_domain',
    'settings.write',
    'Owner: stop sending as this domain (also removes it from Amazon SES; replies go back to "Name via Leadhood" with Reply-To). Needs confirm=true.',
    obj({ domainId: S('From list_send_domains'), confirm: B('Must be true') }, [
      'domainId',
      'confirm',
    ]),
    DESTRUCTIVE,
  ),
  tool(
    'list_email_suppressions',
    'settings.read',
    "Owner: the org's do-not-send list — addresses no mail goes to: hard bounces, spam complaints (from Amazon SES) and ones added by hand. Every send skips them. Also returns 30-day stats (sent, bounces, complaints, rates in %).",
    obj({
      search: S('Address contains'),
      reason: S('bounce | complaint | manual'),
      page: N('1-based'),
      limit: N('Max 200 (default 50)'),
      organizationId: S('Super admin only'),
    }),
    READ,
  ),
  tool(
    'add_email_suppression',
    'settings.write',
    'Owner: put an address on the do-not-send list by hand (they asked not to get mail). Show the address to the user first.',
    obj(
      {
        address: S('Email address'),
        detail: S('Why (optional)'),
        organizationId: S('Super admin only'),
      },
      ['address'],
    ),
    WRITE,
  ),
  tool(
    'remove_email_suppression',
    'settings.write',
    'Owner: take an address off the do-not-send list so it gets mail again (a new hard bounce or complaint puts it back). Mailing an address that bounced or complained hurts delivery for the whole org: show the address and its reason to the user and get a yes first. Needs confirm=true.',
    obj(
      {
        suppressionId: S('From list_email_suppressions'),
        confirm: B('Must be true'),
      },
      ['suppressionId', 'confirm'],
    ),
    DESTRUCTIVE,
  ),
  tool(
    'sync_email_domain_ses',
    'settings.write',
    'Super admin: register / refresh a mail domain (e.g. the platform domain ventaiq.si) in Amazon SES with its DKIM key and MAIL FROM, and return its SES state.',
    obj({ domainId: S('From list_email_domains') }, ['domainId']),
    WRITE,
  ),
  tool(
    'list_email_addresses',
    'settings.read',
    'Email addresses of the org (sales@, member mailboxes like rahul@ventaiq.si) with lead / mailbox / forwarding settings. Owner sees all; a member sees their own. Super admin may pass organizationId (omit = every org).',
    obj({ organizationId: S('Super admin only: another org') }),
    READ,
  ),
  tool(
    'create_email_address',
    'settings.write',
    'Create an email address (org owner or super admin). Give address, or username (+ optional domain, default ventaiq.si). A member mailbox forwards to their personal email by default and makes no leads unless createLeads=true.',
    obj({
      address: S('Full address, e.g. sales@ventaiq.si'),
      username: S('Just the name before @'),
      domain: S('Mail domain, default ventaiq.si'),
      organizationId: S('Super admin only'),
      ...ADDRESS_FIELDS,
    }),
    WRITE,
  ),
  tool(
    'update_email_address',
    'settings.write',
    'Change an email address. Owner / super admin: anything. The mailbox member: forwarding, display name, signature.',
    obj({ addressId: S('From list_email_addresses'), ...ADDRESS_FIELDS }, [
      'addressId',
    ]),
    WRITE,
  ),
  tool(
    'delete_email_address',
    'settings.write',
    'Delete an email address and its mailbox mail (org owner or super admin). Leadhood chats stay. Needs confirm=true.',
    obj(
      { addressId: S('From list_email_addresses'), confirm: B('Must be true') },
      ['addressId', 'confirm'],
    ),
    DESTRUCTIVE,
  ),
  tool(
    'list_email_domains',
    'settings.read',
    'Mail domains this server receives for (ventaiq.si …) with DKIM selector.',
    obj({}),
    READ,
  ),
  tool(
    'create_email_domain',
    'settings.write',
    'Super admin: add a mail domain (makes a DKIM key). Then add the records from get_email_dns_records at the DNS host.',
    obj(
      {
        domain: S('e.g. ventaiq.si'),
        organizationId: S(
          'Only this org may use it; omit = platform domain for every org',
        ),
      },
      ['domain'],
    ),
    WRITE,
  ),
  tool(
    'update_email_domain',
    'settings.write',
    'Super admin: switch a domain on/off, set the optional SMTP relay (smtp://user:pass@host:587, e.g. SES) used as fallback or always, or rotate the DKIM key.',
    obj(
      {
        domainId: S('From list_email_domains'),
        active: B('On/off'),
        relayUrl: S('smtp(s)://… or "" to remove'),
        relayMode: S('fallback | always'),
        rotateDkim: B('New DKIM key + selector (publish the new TXT first)'),
      },
      ['domainId'],
    ),
    WRITE,
  ),
  tool(
    'get_email_dns_records',
    'settings.read',
    'Exact DNS records a mail domain needs (A/AAAA mail host, MX, SPF, DKIM, DMARC).',
    obj({ domainId: S('From list_email_domains') }, ['domainId']),
    READ,
  ),
  tool(
    'list_mailboxes',
    'inbox.read',
    'Mailboxes the caller can open on the Mail page: their own username@ventaiq.si and shared org boxes (owner / box agent / super admin), with unread counts.',
    obj({}),
    READ,
  ),
  tool(
    'list_mailbox_messages',
    'inbox.read',
    'Mails in a mailbox folder (inbox | sent | spam | trash), newest first.',
    obj(
      {
        addressId: S('From list_mailboxes'),
        folder: S('inbox (default) | sent | spam | trash'),
        search: S('Subject / sender contains'),
        page: N('1-based'),
        limit: N('Max 100'),
      },
      ['addressId'],
    ),
    READ,
  ),
  tool(
    'get_mailbox_message',
    'inbox.read',
    'One mail with text, HTML and attachment keys. Marks it read.',
    obj({ messageId: S('From list_mailbox_messages') }, ['messageId']),
    READ,
  ),
  tool(
    'send_mailbox_email',
    'inbox.write',
    'Send a new mail or a reply (replyToMessageId) from a mailbox the caller can open.',
    obj(
      {
        addressId: S('From list_mailboxes'),
        to: A('Recipient addresses'),
        cc: A('Cc addresses'),
        subject: S('Subject (reply: defaults to "Re: …")'),
        text: S('Plain-text body'),
        replyToMessageId: S('Mail being answered'),
      },
      ['addressId', 'to', 'text'],
    ),
    SEND,
  ),
  tool(
    'update_mailbox_message',
    'inbox.write',
    'Move a mail to another folder (inbox | spam | trash) or mark read/unread.',
    obj(
      {
        messageId: S('Mail id'),
        folder: S('inbox | sent | spam | trash'),
        read: B('Read / unread'),
      },
      ['messageId'],
    ),
    WRITE,
  ),
  tool(
    'send_email',
    'inbox.write',
    "Start an email chat with a lead (or any address) from the org's sales address. The reply lands in the Leadhood inbox like WhatsApp. Answer an existing email chat with send_message instead.",
    obj(
      {
        leadId: S("Lead to email (uses the lead's email)"),
        to: S('Address when there is no lead / to override'),
        subject: S('Subject'),
        text: S('Plain-text body'),
        fromAddressId: S(
          'Org address to send from (default: first lead address)',
        ),
      },
      ['subject', 'text'],
    ),
    SEND,
  ),
  tool(
    'list_email_inbound_logs',
    'settings.read',
    'Mail our server received for the org: delivered, spam, dropped (owner / super admin). Use status=spam to review.',
    obj({
      status: S('delivered | spam | dropped | released'),
      limit: N('Max 200'),
      organizationId: S('Super admin only'),
    }),
    READ,
  ),
  tool(
    'release_spam_email',
    'settings.write',
    'Not spam: move a spam mail to the inbox and run the rest (lead / forwarding).',
    obj({ logId: S('From list_email_inbound_logs') }, ['logId']),
    WRITE,
  ),
  tool(
    'delete_email_domain',
    'settings.write',
    'Delete an email domain of the org (super admin only, as on the web). Its addresses stop receiving mail. Needs confirm=true; show the domain and its addresses to the user first.',
    obj(
      { domainId: S('From list_email_domains'), confirm: B('Must be true') },
      ['domainId', 'confirm'],
    ),
    DESTRUCTIVE,
  ),
  tool(
    'get_my_mailbox',
    'settings.read',
    "The caller's own email address in this org (the one their mail and replies use), or null when they have none.",
    obj({}),
    READ,
  ),
  tool(
    'dismiss_forwarding_confirmation',
    'settings.write',
    'Hide the "confirm forwarding" notice of a forwarding address (after the provider\'s confirmation mail was handled). Who may edit that forwarding address only.',
    obj({ forwardingId: S('From list_forwarding_addresses') }, [
      'forwardingId',
    ]),
    WRITE,
  ),
  tool(
    'delete_mailbox_message',
    'settings.write',
    'Delete one mail from a mailbox (the web mailbox Delete). Needs confirm=true; show the subject and sender to the user first.',
    obj(
      {
        messageId: S('From list_mailbox_messages'),
        confirm: B('Must be true'),
      },
      ['messageId', 'confirm'],
    ),
    DESTRUCTIVE,
  ),
];
