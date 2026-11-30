import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { generateKeyPairSync } from 'crypto';
import { and, asc, eq, isNull, or, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  emailAddresses,
  emailDomains,
  emailInboundLogs,
} from '../../../core/database/schema/email.js';
import { users } from '../../../core/database/schema/users.js';
import { organizationMemberships } from '../../../core/database/schema/organization_memberships.js';
import { organizations } from '../../../core/database/schema/organizations.js';
import { encryptSecret } from '../../mcp/mcp-crypto.util.js';
import {
  RESERVED_LOCAL_PARTS,
  emailDomainOf,
  isValidMailboxLocalPart,
  normalizeEmailAddress,
} from '../utils/email-address.util.js';
import {
  mailServerConfig,
  sesConfig as cfgSes,
} from '../utils/mail-server-config.util.js';
import { looksLikeForwardLocalPart } from '../utils/forwarding.util.js';
import { sesDnsRecords } from '../utils/ses.util.js';
import { SesService } from './ses.service.js';

export type EmailActor = {
  userId: string;
  organizationId: string | null;
  role?: string | null;
  isSuperAdmin?: boolean;
};

export type EmailAddressInput = {
  /** super admin only: official box hidden from the org's owner and members */
  adminOnly?: boolean;
  organizationId?: string;
  /** full address, or just the username when domainId / domain is given */
  address?: string;
  username?: string;
  domain?: string;
  displayName?: string | null;
  userId?: string | null;
  createLeads?: boolean;
  mailboxEnabled?: boolean;
  forwardTo?: string | null;
  forwardEnabled?: boolean;
  aiMode?: 'active' | 'passive' | 'disabled';
  assignedUserId?: string | null;
  signature?: string | null;
  active?: boolean;
};

const AI_MODES = new Set(['active', 'passive', 'disabled']);

/** Owner (or super admin) of the org: may create / edit / delete addresses and flip a member's lead switch. */
export function canManageOrgMail(
  actor: EmailActor,
  organizationId: string,
): boolean {
  if (actor.isSuperAdmin) return true;
  return (
    actor.organizationId === organizationId &&
    (actor.role || '').toLowerCase() === 'owner'
  );
}

/** Who may change / delete this address: the org owner, or only super admins for an official box. */
export function canManageAddress(
  actor: EmailActor,
  row: { organizationId: string; adminOnly?: boolean | null },
): boolean {
  if (row.adminOnly) return !!actor.isSuperAdmin;
  return canManageOrgMail(actor, row.organizationId);
}

export type PublicEmailAddress = Omit<
  typeof emailAddresses.$inferSelect,
  never
> & {
  domain: string;
  userName?: string | null;
  userEmail?: string | null;
};

@Injectable()
export class EmailAdminService {
  constructor(
    private readonly database: DatabaseService,
    private readonly ses: SesService,
  ) {}

  private get db() {
    return this.database.db;
  }

  // ---------- domains (super admin) ----------

  async listDomains(actor: EmailActor) {
    const rows = await this.db
      .select()
      .from(emailDomains)
      .where(
        actor.isSuperAdmin
          ? undefined
          : or(
              isNull(emailDomains.organizationId),
              eq(
                emailDomains.organizationId,
                actor.organizationId || '00000000-0000-0000-0000-000000000000',
              ),
            ),
      )
      .orderBy(asc(emailDomains.domain));
    return rows.map((d) => this.publicDomain(d));
  }

  async createDomain(
    actor: EmailActor,
    input: {
      domain: string;
      organizationId?: string | null;
      dkimSelector?: string;
    },
  ) {
    if (!actor.isSuperAdmin) {
      throw new ForbiddenException('Only a super admin can add a mail domain.');
    }
    const domain = (input.domain || '').trim().toLowerCase();
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain)) {
      throw new BadRequestException('Enter a domain like ventaiq.si');
    }
    const [existing] = await this.db
      .select({ id: emailDomains.id })
      .from(emailDomains)
      .where(eq(emailDomains.domain, domain))
      .limit(1);
    if (existing) throw new ConflictException(`${domain} is already added.`);

    const { privateKey, publicKey } = generateDkimKeyPair();
    const selector = (
      input.dkimSelector || defaultDkimSelector()
    ).toLowerCase();
    const [row] = await this.db
      .insert(emailDomains)
      .values({
        domain,
        organizationId: input.organizationId || null,
        dkimSelector: selector,
        dkimPrivateKey: encryptSecret(privateKey),
        dkimPublicKey: publicKey,
      })
      .returning();
    return this.publicDomain(await this.ses.syncDomain(row, true));
  }

  /** Super admin: (re)register the domain in Amazon SES and read its state (e.g. the platform domain). */
  async syncDomainSes(actor: EmailActor, domainId: string) {
    if (!actor.isSuperAdmin) throw new ForbiddenException();
    if (!this.ses.enabled())
      throw new BadRequestException(
        'Amazon SES is not set up on this server (AWS_SES_REGION).',
      );
    const row = await this.getDomainRow(domainId);
    return this.publicDomain(await this.ses.syncDomain(row, true));
  }

  async updateDomain(
    actor: EmailActor,
    domainId: string,
    input: {
      active?: boolean;
      relayUrl?: string | null;
      relayMode?: 'fallback' | 'always';
      rotateDkim?: boolean;
    },
  ) {
    if (!actor.isSuperAdmin) {
      throw new ForbiddenException(
        'Only a super admin can change a mail domain.',
      );
    }
    const domain = await this.getDomainRow(domainId);
    const patch: Partial<typeof emailDomains.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (typeof input.active === 'boolean') patch.active = input.active;
    if (input.relayUrl !== undefined) {
      if (input.relayUrl && !/^smtps?:\/\//i.test(input.relayUrl)) {
        throw new BadRequestException(
          'Relay must look like smtp://user:pass@host:587',
        );
      }
      patch.relay = input.relayUrl
        ? {
            url: encryptSecret(input.relayUrl),
            mode: input.relayMode || 'fallback',
          }
        : null;
    } else if (input.relayMode && domain.relay?.url) {
      patch.relay = { ...domain.relay, mode: input.relayMode };
    }
    if (input.rotateDkim) {
      const { privateKey, publicKey } = generateDkimKeyPair();
      patch.dkimSelector = defaultDkimSelector();
      patch.dkimPrivateKey = encryptSecret(privateKey);
      patch.dkimPublicKey = publicKey;
    }
    const [row] = await this.db
      .update(emailDomains)
      .set(patch)
      .where(eq(emailDomains.id, domainId))
      .returning();
    // A new key: SES must sign with it too.
    return this.publicDomain(
      input.rotateDkim ? await this.ses.syncDomain(row, true) : row,
    );
  }

  async deleteDomain(actor: EmailActor, domainId: string) {
    if (!actor.isSuperAdmin) {
      throw new ForbiddenException(
        'Only a super admin can remove a mail domain.',
      );
    }
    const row = await this.getDomainRow(domainId);
    if (this.ses.enabled())
      await this.ses.safe('delete identity', () =>
        this.ses.deleteIdentity(row.domain),
      );
    await this.db.delete(emailDomains).where(eq(emailDomains.id, domainId));
    return { deleted: true };
  }

  /** The exact DNS records the domain needs for our MX + DKIM. */
  async dnsRecords(actor: EmailActor, domainId: string) {
    const domain = await this.getDomainRow(domainId);
    if (
      !actor.isSuperAdmin &&
      domain.organizationId &&
      domain.organizationId !== actor.organizationId
    ) {
      throw new ForbiddenException();
    }
    return {
      domain: domain.domain,
      records: [
        ...buildDnsRecords(
          domain.domain,
          domain.dkimSelector,
          domain.dkimPublicKey,
        ),
        ...(cfgSes().enabled && cfgSes().region
          ? sesDnsRecords(
              domain.domain,
              cfgSes().region!,
              cfgSes().mailFromSubdomain,
            )
          : []),
      ],
      ses: this.ses.enabled() ? domain.sesStatus || null : { state: 'off' },
    };
  }

  async getDomainRow(domainId: string) {
    const [row] = await this.db
      .select()
      .from(emailDomains)
      .where(eq(emailDomains.id, domainId))
      .limit(1);
    if (!row) throw new NotFoundException('Mail domain not found');
    return row;
  }

  private publicDomain(d: typeof emailDomains.$inferSelect) {
    return {
      id: d.id,
      organizationId: d.organizationId,
      domain: d.domain,
      dkimSelector: d.dkimSelector,
      dkimPublicKey: d.dkimPublicKey,
      relayConfigured: Boolean(d.relay?.url),
      relayMode: d.relay?.mode || null,
      active: d.active,
      ses: this.ses.enabled() ? d.sesStatus || null : { state: 'off' },
      createdAt: d.createdAt,
    };
  }

  // ---------- addresses ----------

  /**
   * Owner / super admin: every address of the org (super admin may pass any org, or none = all).
   * Members: their own mailbox + org addresses they are the agent of.
   */
  async listAddresses(actor: EmailActor, organizationId?: string) {
    const orgId = organizationId || actor.organizationId;
    const rows = await this.db
      .select({
        address: emailAddresses,
        domain: emailDomains.domain,
        userName: users.name,
        userEmail: users.email,
        orgName: organizations.slug,
      })
      .from(emailAddresses)
      .innerJoin(emailDomains, eq(emailDomains.id, emailAddresses.domainId))
      .innerJoin(
        organizations,
        eq(organizations.id, emailAddresses.organizationId),
      )
      .leftJoin(users, eq(users.id, emailAddresses.userId))
      .where(
        actor.isSuperAdmin && !organizationId
          ? undefined
          : eq(
              emailAddresses.organizationId,
              orgId || '00000000-0000-0000-0000-000000000000',
            ),
      )
      .orderBy(asc(emailAddresses.address));
    const manage = orgId
      ? canManageOrgMail(actor, orgId)
      : !!actor.isSuperAdmin;
    return rows
      .filter((r) => !r.address.adminOnly || actor.isSuperAdmin)
      .filter(
        (r) =>
          manage ||
          r.address.userId === actor.userId ||
          r.address.assignedUserId === actor.userId,
      )
      .map((r) => ({
        ...r.address,
        domain: r.domain,
        userName: r.userName,
        userEmail: r.userEmail,
        organizationName: r.orgName,
        canManage: canManageAddress(actor, r.address),
      }));
  }

  async getAddress(id: string) {
    const [row] = await this.db
      .select()
      .from(emailAddresses)
      .where(eq(emailAddresses.id, id))
      .limit(1);
    if (!row) throw new NotFoundException('Email address not found');
    return row;
  }

  async getAddressByEmail(address: string) {
    const [row] = await this.db
      .select()
      .from(emailAddresses)
      .where(eq(emailAddresses.address, address))
      .limit(1);
    return row || null;
  }

  /** The member's own Leadhood mailbox (username@ventaiq.si), if one was made. */
  async getUserMailbox(userId: string, organizationId?: string | null) {
    const rows = await this.db
      .select()
      .from(emailAddresses)
      .where(
        and(
          eq(emailAddresses.userId, userId),
          eq(emailAddresses.active, true),
          eq(emailAddresses.kind, 'mailbox'),
        ),
      )
      .orderBy(asc(emailAddresses.createdAt));
    return (
      rows.find((r) => r.organizationId === organizationId) || rows[0] || null
    );
  }

  async createAddress(actor: EmailActor, input: EmailAddressInput) {
    const organizationId = input.organizationId || actor.organizationId;
    if (!organizationId)
      throw new BadRequestException('organizationId is required');
    if (!canManageOrgMail(actor, organizationId)) {
      throw new ForbiddenException(
        'Only the org owner or a super admin can create email addresses.',
      );
    }
    if (input.adminOnly && !actor.isSuperAdmin) {
      throw new ForbiddenException(
        'Only a super admin can create an official (super admin only) address.',
      );
    }

    let address = normalizeEmailAddress(input.address);
    if (!address && input.username) {
      const domainName = (
        input.domain || mailServerConfig().platformDomain
      ).toLowerCase();
      address = normalizeEmailAddress(
        `${input.username.trim().toLowerCase()}@${domainName}`,
      );
    }
    if (!address)
      throw new BadRequestException('Enter a valid email address or username');

    const local = address.split('@')[0];
    const domainName = emailDomainOf(address);
    const [domain] = await this.db
      .select()
      .from(emailDomains)
      .where(eq(emailDomains.domain, domainName))
      .limit(1);
    if (!domain) {
      throw new BadRequestException(
        `${domainName} is not a mail domain on this server.`,
      );
    }
    if (domain.organizationId && domain.organizationId !== organizationId) {
      throw new ForbiddenException(
        `${domainName} belongs to another organization.`,
      );
    }
    // Leadhood's own domains (ventaiq.si mailboxes) are for the Leadhood team only. Customer orgs
    // forward their own mailbox to a forwarding address instead (Settings → Email).
    if (!domain.organizationId && !actor.isSuperAdmin) {
      throw new ForbiddenException(
        'Leadhood mailboxes are made by Leadhood only. Use "Get my forwarding address" to bring your own email into Leadhood.',
      );
    }
    if (domain.sendOnly) {
      throw new BadRequestException(
        'Sending domains are set up under Forwarding, not here.',
      );
    }
    // <name>-<8 hex> is the forwarding-address shape; keep team mailboxes clearly apart.
    if (looksLikeForwardLocalPart(local)) {
      throw new BadRequestException(
        'Usernames ending in "-" plus 8 letters/digits look like forwarding addresses. Pick another.',
      );
    }
    if (!isValidMailboxLocalPart(local)) {
      throw new BadRequestException(
        'Username may use a-z, 0-9, dot, dash, underscore (2–40 characters).',
      );
    }
    if (
      !domain.organizationId &&
      RESERVED_LOCAL_PARTS.has(local) &&
      !actor.isSuperAdmin
    ) {
      throw new BadRequestException(`${local}@ is reserved.`);
    }
    if (await this.getAddressByEmail(address)) {
      throw new ConflictException(`${address} is already taken.`);
    }

    const userId = input.userId || null;
    if (userId) await this.assertMember(organizationId, userId);
    if (input.assignedUserId)
      await this.assertMember(organizationId, input.assignedUserId);

    // A member mailbox forwards to their personal email by default (they can turn it off).
    let forwardTo =
      input.forwardTo !== undefined
        ? this.checkForwardTo(input.forwardTo)
        : null;
    let forwardEnabled = input.forwardEnabled ?? false;
    if (userId && input.forwardTo === undefined) {
      const [u] = await this.db
        .select({ email: users.email })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);
      forwardTo = this.checkForwardTo(u?.email || null, true);
      forwardEnabled = input.forwardEnabled ?? Boolean(forwardTo);
    }

    const [row] = await this.db
      .insert(emailAddresses)
      .values({
        organizationId,
        domainId: domain.id,
        address,
        displayName: input.displayName?.trim() || null,
        userId,
        // Member mailbox: no leads unless the owner switches it on. Org address: leads by default.
        // Official super-admin box: never leads.
        createLeads: input.adminOnly ? false : (input.createLeads ?? !userId),
        adminOnly: Boolean(input.adminOnly),
        mailboxEnabled: input.mailboxEnabled ?? true,
        forwardTo,
        forwardEnabled: forwardEnabled && Boolean(forwardTo),
        aiMode:
          this.checkAiMode(input.aiMode) || (userId ? 'passive' : 'active'),
        assignedUserId: input.assignedUserId || null,
        signature: input.signature ?? null,
        active: input.active ?? true,
        createdById: actor.userId,
      })
      .returning();
    return row;
  }

  /**
   * Owner / super admin: anything. The mailbox's own member: forwarding on/off,
   * display name and signature only (not the lead switch — that's the owner's call).
   */
  async updateAddress(actor: EmailActor, id: string, input: EmailAddressInput) {
    const row = await this.getAddress(id);
    const manage = canManageAddress(actor, row);
    const isSelf = row.userId === actor.userId && !row.adminOnly;
    if (!manage && !isSelf) throw new ForbiddenException();

    const patch: Partial<typeof emailAddresses.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (input.displayName !== undefined)
      patch.displayName = input.displayName?.trim() || null;
    if (input.signature !== undefined) patch.signature = input.signature;
    if (input.forwardEnabled !== undefined)
      patch.forwardEnabled = Boolean(input.forwardEnabled);
    if (input.forwardTo !== undefined) {
      if (!manage && !isSelf) throw new ForbiddenException();
      patch.forwardTo = this.checkForwardTo(input.forwardTo);
    }
    if (manage) {
      if (input.adminOnly !== undefined) {
        if (!actor.isSuperAdmin)
          throw new ForbiddenException('Only a super admin can change that.');
        patch.adminOnly = Boolean(input.adminOnly);
      }
      if (input.createLeads !== undefined)
        patch.createLeads = Boolean(input.createLeads);
      if (input.mailboxEnabled !== undefined)
        patch.mailboxEnabled = Boolean(input.mailboxEnabled);
      if (input.aiMode !== undefined)
        patch.aiMode = this.checkAiMode(input.aiMode) || row.aiMode;
      if (input.active !== undefined) patch.active = Boolean(input.active);
      if (input.assignedUserId !== undefined) {
        if (input.assignedUserId)
          await this.assertMember(row.organizationId, input.assignedUserId);
        patch.assignedUserId = input.assignedUserId || null;
      }
      if (input.userId !== undefined) {
        if (input.userId)
          await this.assertMember(row.organizationId, input.userId);
        patch.userId = input.userId || null;
      }
    } else if (
      input.createLeads !== undefined ||
      input.aiMode !== undefined ||
      input.active !== undefined ||
      input.assignedUserId !== undefined ||
      input.userId !== undefined
    ) {
      throw new ForbiddenException('Only the org owner can change that.');
    }
    const forwardTo =
      patch.forwardTo !== undefined ? patch.forwardTo : row.forwardTo;
    if ((patch.forwardEnabled ?? row.forwardEnabled) && !forwardTo) {
      throw new BadRequestException('Set a forward-to address first.');
    }
    const [updated] = await this.db
      .update(emailAddresses)
      .set(patch)
      .where(eq(emailAddresses.id, id))
      .returning();
    return updated;
  }

  async deleteAddress(actor: EmailActor, id: string) {
    const row = await this.getAddress(id);
    if (!canManageAddress(actor, row)) {
      throw new ForbiddenException(
        'Only the org owner or a super admin can delete an address.',
      );
    }
    // Mailbox mail is deleted with it (FK cascade). CRM conversations stay.
    await this.db.delete(emailAddresses).where(eq(emailAddresses.id, id));
    return { deleted: true, address: row.address };
  }

  /** Super admin: a person's login (personal) email and their @ventaiq.si mailbox. */
  async getUserEmails(actor: EmailActor, userId: string) {
    if (!actor.isSuperAdmin) throw new ForbiddenException();
    const [u] = await this.db
      .select({ id: users.id, name: users.name, email: users.email })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    if (!u) throw new NotFoundException('User not found');
    const boxes = await this.db
      .select()
      .from(emailAddresses)
      .where(eq(emailAddresses.userId, userId))
      .orderBy(asc(emailAddresses.createdAt));
    const orgs = await this.db
      .select({ id: organizations.id, slug: organizations.slug })
      .from(organizationMemberships)
      .innerJoin(
        organizations,
        eq(organizations.id, organizationMemberships.organizationId),
      )
      .where(eq(organizationMemberships.userId, userId));
    return {
      user: u,
      mailbox: boxes[0] || null,
      mailboxes: boxes,
      organizations: orgs,
      platformDomain: mailServerConfig().platformDomain,
    };
  }

  /**
   * Super admin: change the login email and/or the Leadhood username (renames the mailbox,
   * keeps its mail; makes one in the person's first org if they have none).
   */
  async setUserEmails(
    actor: EmailActor,
    userId: string,
    input: {
      email?: string | null;
      ventaiqUsername?: string | null;
      organizationId?: string | null;
    },
  ) {
    if (!actor.isSuperAdmin)
      throw new ForbiddenException('Only a super admin can change these.');
    const current = await this.getUserEmails(actor, userId);

    if (
      input.email !== undefined &&
      input.email !== null &&
      input.email.trim()
    ) {
      const email = normalizeEmailAddress(input.email);
      if (!email) throw new BadRequestException('Enter a valid personal email');
      if (emailDomainOf(email) === mailServerConfig().platformDomain) {
        throw new BadRequestException(
          'The login email must be a personal (outside) email, not a Leadhood address.',
        );
      }
      if (email !== current.user.email.toLowerCase()) {
        const [taken] = await this.db
          .select({ id: users.id })
          .from(users)
          .where(sql`lower(${users.email}) = ${email}`)
          .limit(1);
        if (taken && taken.id !== userId)
          throw new ConflictException(
            `${email} is already used by another account.`,
          );
        await this.db
          .update(users)
          .set({ email, updatedAt: new Date() })
          .where(eq(users.id, userId));
        // Forwarding that pointed at the old login email follows the new one.
        await this.db
          .update(emailAddresses)
          .set({ forwardTo: email, updatedAt: new Date() })
          .where(
            and(
              eq(emailAddresses.userId, userId),
              sql`lower(${emailAddresses.forwardTo}) = ${current.user.email.toLowerCase()}`,
            ),
          );
      }
    }

    if (
      input.ventaiqUsername !== undefined &&
      input.ventaiqUsername !== null &&
      input.ventaiqUsername.trim()
    ) {
      const local = input.ventaiqUsername
        .trim()
        .toLowerCase()
        .replace(/@.*$/, '');
      if (!isValidMailboxLocalPart(local)) {
        throw new BadRequestException(
          'Username may use a-z, 0-9, dot, dash, underscore (2–40 characters).',
        );
      }
      const address = `${local}@${mailServerConfig().platformDomain}`;
      const box = current.mailbox;
      if (!box || box.address !== address) {
        const owner = await this.getAddressByEmail(address);
        if (owner && owner.id !== box?.id)
          throw new ConflictException(`${address} is already taken.`);
        if (box) {
          await this.db
            .update(emailAddresses)
            .set({ address, updatedAt: new Date() })
            .where(eq(emailAddresses.id, box.id));
        } else {
          const orgId = input.organizationId || current.organizations[0]?.id;
          if (!orgId)
            throw new BadRequestException(
              'This person is in no organization; add them to one first.',
            );
          await this.createAddress(actor, {
            organizationId: orgId,
            username: local,
            userId,
          });
        }
      }
    }
    return this.getUserEmails(actor, userId);
  }

  async listInboundLogs(
    actor: EmailActor,
    opts: { organizationId?: string; status?: string; limit?: number },
  ) {
    const orgId = opts.organizationId || actor.organizationId;
    if (!actor.isSuperAdmin && (!orgId || !canManageOrgMail(actor, orgId))) {
      throw new ForbiddenException();
    }
    const conds = [] as any[];
    if (orgId && !(actor.isSuperAdmin && !opts.organizationId))
      conds.push(eq(emailInboundLogs.organizationId, orgId));
    if (opts.status) conds.push(eq(emailInboundLogs.status, opts.status));
    const rows = await this.db
      .select({
        id: emailInboundLogs.id,
        organizationId: emailInboundLogs.organizationId,
        fromAddress: emailInboundLogs.fromAddress,
        recipients: emailInboundLogs.recipients,
        subject: emailInboundLogs.subject,
        spamScore: emailInboundLogs.spamScore,
        status: emailInboundLogs.status,
        detail: emailInboundLogs.detail,
        createdAt: emailInboundLogs.createdAt,
      })
      .from(emailInboundLogs)
      .where(conds.length ? and(...conds) : undefined)
      .orderBy(emailInboundLogs.createdAt)
      .limit(Math.min(Math.max(opts.limit || 50, 1), 200));
    return rows.reverse();
  }

  private checkAiMode(mode: string | undefined | null) {
    if (!mode) return null;
    if (!AI_MODES.has(mode))
      throw new BadRequestException(
        'aiMode must be active, passive or disabled',
      );
    return mode;
  }

  /** Forwarding target must be an outside address (a loop otherwise). */
  private checkForwardTo(
    raw: string | null | undefined,
    soft = false,
  ): string | null {
    if (!raw) return null;
    const addr = normalizeEmailAddress(raw);
    if (!addr) {
      if (soft) return null;
      throw new BadRequestException('Forward-to must be a valid email address');
    }
    const cfg = mailServerConfig();
    if (emailDomainOf(addr) === cfg.platformDomain) {
      if (soft) return null;
      throw new BadRequestException(
        'Forward to a personal (outside) email, not a Leadhood address.',
      );
    }
    return addr;
  }

  private async assertMember(organizationId: string, userId: string) {
    const [m] = await this.db
      .select({ userId: organizationMemberships.userId })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, organizationId),
          eq(organizationMemberships.userId, userId),
        ),
      )
      .limit(1);
    if (!m)
      throw new BadRequestException(
        'That user is not a member of this organization.',
      );
  }
}

export function generateDkimKeyPair(): {
  privateKey: string;
  publicKey: string;
} {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'der' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  return { privateKey, publicKey: Buffer.from(publicKey).toString('base64') };
}

/** v202610 — one selector per rotation month. */
export function defaultDkimSelector(now = new Date()): string {
  return `v${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
}

export type DnsRecord = {
  type: 'A' | 'AAAA' | 'MX' | 'TXT';
  name: string;
  value: string;
  priority?: number;
  note?: string;
};

export function buildDnsRecords(
  domain: string,
  selector: string,
  dkimPublicKey: string,
): DnsRecord[] {
  const cfg = mailServerConfig();
  const records: DnsRecord[] = [];
  if (cfg.mxHost.endsWith(`.${domain}`)) {
    const host = cfg.mxHost.slice(0, -(domain.length + 1));
    records.push({
      type: 'A',
      name: host,
      value: cfg.serverIpv4,
      note: 'DNS only (grey cloud)',
    });
    if (cfg.serverIpv6)
      records.push({
        type: 'AAAA',
        name: host,
        value: cfg.serverIpv6,
        note: 'DNS only (grey cloud)',
      });
  }
  records.push({ type: 'MX', name: '@', value: cfg.mxHost, priority: 10 });
  const ip6 = cfg.serverIpv6 ? ` ip6:${cfg.serverIpv6}` : '';
  records.push({
    type: 'TXT',
    name: '@',
    value: `v=spf1 ip4:${cfg.serverIpv4}${ip6} ~all`,
    note: 'replaces the old SPF (only one SPF record allowed)',
  });
  records.push({
    type: 'TXT',
    name: `${selector}._domainkey`,
    value: `v=DKIM1; k=rsa; p=${dkimPublicKey}`,
  });
  records.push({
    type: 'TXT',
    name: '_dmarc',
    value: `v=DMARC1; p=none; rua=mailto:dmarc@${domain}; adkim=r; aspf=r`,
    note: 'start with p=none; move to p=quarantine after 2 clean weeks',
  });
  return records;
}
