import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { promises as dns } from 'dns';
import { and, asc, eq } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  emailAddresses,
  emailDomains,
} from '../../../core/database/schema/email.js';
import { organizations } from '../../../core/database/schema/organizations.js';
import { organizationMemberships } from '../../../core/database/schema/organization_memberships.js';
import { users } from '../../../core/database/schema/users.js';
import { encryptSecret } from '../../mcp/mcp-crypto.util.js';
import {
  emailDomainOf,
  normalizeEmailAddress,
} from '../utils/email-address.util.js';
import { forwardLocalPart } from '../utils/forwarding.util.js';
import { mailServerConfig } from '../utils/mail-server-config.util.js';
import {
  recommendedDmarc,
  sesDnsRecords,
  sesMailFromDomain,
  type SesStatus,
} from '../utils/ses.util.js';
import { SesService } from './ses.service.js';
import {
  EmailDeliverabilityService,
  type DeliveryStats,
} from './email-deliverability.service.js';
import {
  canManageOrgMail,
  defaultDkimSelector,
  generateDkimKeyPair,
  type EmailActor,
} from './email-admin.service.js';

export type ForwardInput = {
  organizationId?: string;
  /** a member's own forward (their personal inbox); omit for a team address */
  userId?: string | null;
  /** the customer's own address that forwards to us, e.g. sales@theirdomain.com */
  sourceAddress?: string | null;
  displayName?: string | null;
  createLeads?: boolean;
  aiMode?: 'active' | 'passive' | 'disabled';
  /** who gets new leads (team address); a member's forward goes to that member */
  assignedUserId?: string | null;
  signature?: string | null;
  active?: boolean;
};

const AI_MODES = new Set(['active', 'passive', 'disabled']);

/**
 * Option 1 email for customer orgs: we never host their domain. Each org / member gets an
 * unguessable <slug>-<8 hex>@ventaiq.si address, sets a forward in their own mailbox, and mail lands
 * in the CRM. Optional "send as" their domain once they add our SPF include + DKIM key.
 */
@Injectable()
export class EmailForwardingService {
  constructor(
    private readonly database: DatabaseService,
    private readonly ses: SesService,
    private readonly deliverability: EmailDeliverabilityService,
  ) {}

  private get db() {
    return this.database.db;
  }

  /** The forwarding receive domain (ventaiq.si unless EMAIL_FORWARD_DOMAIN says otherwise), made on first use. */
  async ensureForwardDomain() {
    const name = mailServerConfig().forwardDomain;
    const [row] = await this.db
      .select()
      .from(emailDomains)
      .where(eq(emailDomains.domain, name))
      .limit(1);
    if (row) return row;
    // Mail sent from forward addresses is signed with the platform domain's key (relaxed DKIM
    // alignment), so this key is never published — it only fills the required columns.
    const k = generateDkimKeyPair();
    const [created] = await this.db
      .insert(emailDomains)
      .values({
        domain: name,
        organizationId: null,
        dkimSelector: defaultDkimSelector(),
        dkimPrivateKey: encryptSecret(k.privateKey),
        dkimPublicKey: k.publicKey,
      })
      .onConflictDoNothing()
      .returning();
    if (created) return created;
    const [again] = await this.db
      .select()
      .from(emailDomains)
      .where(eq(emailDomains.domain, name))
      .limit(1);
    return again;
  }

  private canEditForward(
    actor: EmailActor,
    row: { organizationId: string; userId: string | null },
  ) {
    return (
      canManageOrgMail(actor, row.organizationId) ||
      (!!row.userId && row.userId === actor.userId)
    );
  }

  async listForwards(actor: EmailActor, organizationId?: string) {
    const orgId = organizationId || actor.organizationId;
    if (!orgId) throw new BadRequestException('Pick an organization first');
    const manage = canManageOrgMail(actor, orgId);
    const rows = await this.db
      .select({ a: emailAddresses, userName: users.name })
      .from(emailAddresses)
      .leftJoin(users, eq(users.id, emailAddresses.userId))
      .where(
        and(
          eq(emailAddresses.organizationId, orgId),
          eq(emailAddresses.kind, 'forward'),
        ),
      )
      .orderBy(asc(emailAddresses.createdAt));
    const sendDomains = await this.listSendDomainsRaw(orgId);
    return rows
      .filter((r) => manage || r.a.userId === actor.userId)
      .map((r) => ({
        id: r.a.id,
        address: r.a.address,
        displayName: r.a.displayName,
        sourceAddress: r.a.sourceAddress,
        userId: r.a.userId,
        userName: r.userName,
        assignedUserId: r.a.assignedUserId,
        createLeads: r.a.createLeads,
        aiMode: r.a.aiMode,
        active: r.a.active,
        signature: r.a.signature,
        lastReceivedAt: r.a.lastReceivedAt,
        pendingConfirmation: r.a.verification || null,
        status: r.a.lastReceivedAt
          ? 'connected'
          : r.a.verification
            ? 'confirm'
            : 'waiting',
        sendsAs: sendAsFor(r.a.sourceAddress, sendDomains),
        canManage: this.canEditForward(actor, r.a),
      }));
  }

  async createForward(actor: EmailActor, input: ForwardInput) {
    const organizationId = input.organizationId || actor.organizationId;
    if (!organizationId)
      throw new BadRequestException('Pick an organization first');
    const manage = canManageOrgMail(actor, organizationId);
    const userId = input.userId || null;
    // A member may make their own forward; anything else is the owner's (or a super admin's).
    if (!manage && !(userId && userId === actor.userId)) {
      throw new ForbiddenException(
        'Only the org owner can create team forwarding addresses.',
      );
    }
    if (!manage && !(await this.isMember(organizationId, actor.userId)))
      throw new ForbiddenException();
    if (userId) await this.assertMember(organizationId, userId);
    if (input.assignedUserId)
      await this.assertMember(organizationId, input.assignedUserId);
    const source = this.checkSource(input.sourceAddress);

    const [org] = await this.db
      .select({ slug: organizations.slug })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    let label = (org?.slug || 'org').replace(/-[a-z0-9]{6}$/, '');
    if (userId) {
      const [u] = await this.db
        .select({ name: users.name })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);
      label = `${label}-${(u?.name || 'member').split(/\s+/)[0]}`;
    }
    const domain = await this.ensureForwardDomain();
    for (let attempt = 0; attempt < 5; attempt++) {
      const address = `${forwardLocalPart(label)}@${domain.domain}`;
      const [row] = await this.db
        .insert(emailAddresses)
        .values({
          organizationId,
          domainId: domain.id,
          address,
          kind: 'forward',
          displayName: input.displayName?.trim() || null,
          userId,
          sourceAddress: source,
          createLeads: input.createLeads ?? true,
          mailboxEnabled: false,
          aiMode:
            this.checkAiMode(input.aiMode) || (userId ? 'passive' : 'active'),
          assignedUserId: userId ? userId : input.assignedUserId || null,
          signature: input.signature ?? null,
          createdById: actor.userId,
        })
        .onConflictDoNothing()
        .returning();
      if (row)
        return (await this.listForwards(actor, organizationId)).find(
          (f) => f.id === row.id,
        );
    }
    throw new ConflictException('Could not make a unique address, try again');
  }

  async updateForward(actor: EmailActor, id: string, input: ForwardInput) {
    const row = await this.getForward(id);
    if (!this.canEditForward(actor, row)) throw new ForbiddenException();
    const manage = canManageOrgMail(actor, row.organizationId);
    const patch: Partial<typeof emailAddresses.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (input.sourceAddress !== undefined)
      patch.sourceAddress = this.checkSource(input.sourceAddress);
    if (input.displayName !== undefined)
      patch.displayName = input.displayName?.trim() || null;
    if (input.signature !== undefined) patch.signature = input.signature;
    if (input.aiMode !== undefined)
      patch.aiMode = this.checkAiMode(input.aiMode) || row.aiMode;
    if (input.createLeads !== undefined)
      patch.createLeads = Boolean(input.createLeads);
    if (input.active !== undefined) patch.active = Boolean(input.active);
    if (input.assignedUserId !== undefined || input.userId !== undefined) {
      if (!manage)
        throw new ForbiddenException(
          'Only the org owner can change who gets this mail.',
        );
      if (input.userId !== undefined) {
        if (input.userId)
          await this.assertMember(row.organizationId, input.userId);
        patch.userId = input.userId || null;
      }
      if (input.assignedUserId !== undefined) {
        if (input.assignedUserId)
          await this.assertMember(row.organizationId, input.assignedUserId);
        patch.assignedUserId = input.assignedUserId || null;
      }
    }
    await this.db
      .update(emailAddresses)
      .set(patch)
      .where(eq(emailAddresses.id, id));
    return (await this.listForwards(actor, row.organizationId)).find(
      (f) => f.id === id,
    );
  }

  /** The user finished the provider's confirmation: hide the code/link. */
  async dismissConfirmation(actor: EmailActor, id: string) {
    const row = await this.getForward(id);
    if (!this.canEditForward(actor, row)) throw new ForbiddenException();
    await this.db
      .update(emailAddresses)
      .set({ verification: null, updatedAt: new Date() })
      .where(eq(emailAddresses.id, id));
    return { ok: true };
  }

  async deleteForward(actor: EmailActor, id: string) {
    const row = await this.getForward(id);
    if (!this.canEditForward(actor, row)) throw new ForbiddenException();
    await this.db.delete(emailAddresses).where(eq(emailAddresses.id, id));
    return { deleted: true, address: row.address };
  }

  // ---------- send as their own domain ----------

  async listSendDomains(actor: EmailActor, organizationId?: string) {
    const orgId = organizationId || actor.organizationId;
    if (!orgId || !canManageOrgMail(actor, orgId))
      throw new ForbiddenException();
    const [rows, stats] = await Promise.all([
      this.listSendDomainsRaw(orgId),
      this.deliverability.stats(orgId),
    ]);
    return rows.map((d) => this.publicSendDomain(d, stats.byDomain[d.domain]));
  }

  async addSendDomain(
    actor: EmailActor,
    input: { organizationId?: string; domain: string },
  ) {
    const orgId = input.organizationId || actor.organizationId;
    if (!orgId || !canManageOrgMail(actor, orgId)) {
      throw new ForbiddenException(
        'Only the org owner can add a sending domain.',
      );
    }
    const domain = (input.domain || '')
      .trim()
      .toLowerCase()
      .replace(/^.*@/, '');
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain))
      throw new BadRequestException('Enter a domain like stoneexpert.in');
    const cfg = mailServerConfig();
    if (
      domain === cfg.platformDomain ||
      domain.endsWith(`.${cfg.platformDomain}`)
    ) {
      throw new BadRequestException('That is a Leadhood domain.');
    }
    const [existing] = await this.db
      .select()
      .from(emailDomains)
      .where(eq(emailDomains.domain, domain))
      .limit(1);
    if (existing) {
      if (existing.organizationId !== orgId)
        throw new ConflictException(
          `${domain} is already used by another organization.`,
        );
      return this.publicSendDomain(existing);
    }
    const k = generateDkimKeyPair();
    const [row] = await this.db
      .insert(emailDomains)
      .values({
        domain,
        organizationId: orgId,
        sendOnly: true,
        dkimSelector: cfg.sendAsSelector,
        dkimPrivateKey: encryptSecret(k.privateKey),
        dkimPublicKey: k.publicKey,
      })
      .returning();
    return this.publicSendDomain(await this.ses.syncDomain(row, true));
  }

  /**
   * Live check: DNS (DKIM with our key, SPF include or the SES MAIL FROM pair, DMARC) and,
   * with SES on, the SES identity (made now if missing). Verified = mail can go out as it.
   */
  async verifySendDomain(actor: EmailActor, domainId: string) {
    const row = await this.getSendDomain(domainId);
    if (!canManageOrgMail(actor, row.organizationId!))
      throw new ForbiddenException();
    const cfg = mailServerConfig();
    const synced = await this.ses.syncDomain(row, false);
    const ses = (synced.sesStatus as SesStatus | null) || null;
    const check = await checkSendDomainDns(
      row.domain,
      row.dkimSelector,
      row.dkimPublicKey,
      undefined,
      this.dnsOptions(),
    );
    const sesBlocks =
      cfg.sendMode === 'ses' && !(ses && ses.verifiedForSending);
    if (sesBlocks) {
      check.ok = false;
      check.detail = [
        check.detail === 'all good' ? '' : check.detail,
        ses?.state === 'error'
          ? `Amazon SES: ${ses.error || 'not reachable'}`
          : 'Amazon SES has not verified the DKIM record yet (it checks every few minutes, up to 72 hours)',
      ]
        .filter(Boolean)
        .join('; ');
    }
    const [updated] = await this.db
      .update(emailDomains)
      .set({
        lastCheck: check,
        verifiedAt: check.ok ? row.verifiedAt || new Date() : null,
        updatedAt: new Date(),
      })
      .where(eq(emailDomains.id, domainId))
      .returning();
    const stats = await this.deliverability.stats(row.organizationId!);
    return this.publicSendDomain(updated, stats.byDomain[row.domain]);
  }

  async deleteSendDomain(actor: EmailActor, domainId: string) {
    const row = await this.getSendDomain(domainId);
    if (!canManageOrgMail(actor, row.organizationId!))
      throw new ForbiddenException();
    if (this.ses.enabled())
      await this.ses.safe('delete identity', () =>
        this.ses.deleteIdentity(row.domain),
      );
    await this.db.delete(emailDomains).where(eq(emailDomains.id, domainId));
    return { deleted: true, domain: row.domain };
  }

  private dnsOptions(): SendDomainDnsOptions {
    const cfg = mailServerConfig();
    return {
      requireSpfInclude: cfg.sendMode !== 'ses',
      ses:
        cfg.ses.enabled && cfg.ses.region
          ? {
              region: cfg.ses.region,
              mailFromSubdomain: cfg.ses.mailFromSubdomain,
            }
          : null,
    };
  }

  private async listSendDomainsRaw(orgId: string) {
    return this.db
      .select()
      .from(emailDomains)
      .where(
        and(
          eq(emailDomains.organizationId, orgId),
          eq(emailDomains.sendOnly, true),
        ),
      )
      .orderBy(asc(emailDomains.domain));
  }

  private publicSendDomain(
    d: typeof emailDomains.$inferSelect,
    stats?: DeliveryStats,
  ) {
    const cfg = mailServerConfig();
    const opts = this.dnsOptions();
    return {
      id: d.id,
      domain: d.domain,
      verified: !!d.verifiedAt,
      verifiedAt: d.verifiedAt,
      lastCheck: d.lastCheck,
      /** How mail leaves our server: ses | direct | relay | log */
      sendMode: cfg.sendMode,
      ses: this.ses.enabled()
        ? (d.sesStatus as SesStatus | null) || {
            state: 'not_created',
            dkim: null,
            mailFrom: null,
            mailFromDomain: null,
            verifiedForSending: false,
            syncedAt: null,
          }
        : { state: 'off' },
      stats: stats || {
        days: 30,
        sent: 0,
        delivered: 0,
        bounces: 0,
        complaints: 0,
        bounceRate: null,
        complaintRate: null,
      },
      records: sendAsRecords(d.domain, d.dkimSelector, d.dkimPublicKey, opts),
    };
  }

  private async getSendDomain(id: string) {
    const [row] = await this.db
      .select()
      .from(emailDomains)
      .where(and(eq(emailDomains.id, id), eq(emailDomains.sendOnly, true)))
      .limit(1);
    if (!row) throw new NotFoundException('Sending domain not found');
    return row;
  }

  private async getForward(id: string) {
    const [row] = await this.db
      .select()
      .from(emailAddresses)
      .where(and(eq(emailAddresses.id, id), eq(emailAddresses.kind, 'forward')))
      .limit(1);
    if (!row) throw new NotFoundException('Forwarding address not found');
    return row;
  }

  private checkSource(raw: string | null | undefined): string | null {
    if (raw === undefined || raw === null || !String(raw).trim()) return null;
    const addr = normalizeEmailAddress(raw);
    if (!addr)
      throw new BadRequestException(
        'Enter the address you forward from, e.g. sales@yourdomain.com',
      );
    const cfg = mailServerConfig();
    const dom = emailDomainOf(addr);
    if (dom === cfg.platformDomain || dom.endsWith(`.${cfg.platformDomain}`)) {
      throw new BadRequestException(
        'That is a Leadhood address — enter your own mailbox.',
      );
    }
    return addr;
  }

  private checkAiMode(mode: string | undefined | null) {
    if (!mode) return null;
    if (!AI_MODES.has(mode))
      throw new BadRequestException(
        'aiMode must be active, passive or disabled',
      );
    return mode;
  }

  private async isMember(organizationId: string, userId: string) {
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
    return !!m;
  }

  private async assertMember(organizationId: string, userId: string) {
    if (!(await this.isMember(organizationId, userId))) {
      throw new BadRequestException(
        'That user is not a member of this organization.',
      );
    }
  }
}

/** Forward address → "sends as sales@theirdomain.com" when that domain is verified, else null. */
export function sendAsFor(
  sourceAddress: string | null | undefined,
  domains: Array<{ domain: string; verifiedAt: Date | null }>,
): string | null {
  if (!sourceAddress) return null;
  const d = emailDomainOf(sourceAddress);
  return domains.some((x) => x.domain === d && x.verifiedAt)
    ? sourceAddress
    : null;
}

export type SendDomainDnsOptions = {
  /** Root SPF must include ours (direct / relay sending). Off when all mail goes through SES. */
  requireSpfInclude?: boolean;
  /** SES on: also the custom MAIL FROM pair (bounce.<domain> MX + SPF). */
  ses?: { region: string; mailFromSubdomain: string } | null;
};

export type SendDomainRecord = {
  type: string;
  name: string;
  value: string;
  priority?: number;
  note?: string;
  /** spf | dkim | mail_from_mx | mail_from_spf | dmarc — matches the check result */
  purpose: string;
  required: boolean;
};

export function sendAsRecords(
  domain: string,
  selector: string,
  publicKey: string,
  opts: SendDomainDnsOptions = {},
): SendDomainRecord[] {
  const cfg = mailServerConfig();
  const out: SendDomainRecord[] = [];
  if (opts.requireSpfInclude !== false) {
    out.push({
      type: 'TXT',
      name: '@',
      value: `include:${cfg.spfInclude}`,
      note: `Add "include:${cfg.spfInclude}" inside your existing SPF record (only one "v=spf1" record may exist). No SPF yet? Use: v=spf1 include:${cfg.spfInclude} ~all`,
      purpose: 'spf',
      required: true,
    });
  }
  out.push({
    type: 'TXT',
    name: `${selector}._domainkey`,
    value: `v=DKIM1; k=rsa; p=${publicKey}`,
    note: `Full name: ${selector}._domainkey.${domain}`,
    purpose: 'dkim',
    required: true,
  });
  if (opts.ses) {
    const [mx, txt] = sesDnsRecords(
      domain,
      opts.ses.region,
      opts.ses.mailFromSubdomain,
    );
    out.push({ ...mx, purpose: 'mail_from_mx', required: false });
    out.push({ ...txt, purpose: 'mail_from_spf', required: false });
  }
  out.push({ ...recommendedDmarc(domain), purpose: 'dmarc', required: false });
  return out;
}

export type SendDomainCheck = {
  ok: boolean;
  spf: boolean;
  dkim: boolean;
  spfRecord: string | null;
  /** _dmarc record present (recommended, not required) */
  dmarc: boolean;
  dmarcRecord: string | null;
  /** SES custom MAIL FROM records found; null when SES is off */
  mailFrom: boolean | null;
  detail: string;
  checkedAt: string;
};

export async function checkSendDomainDns(
  domain: string,
  selector: string,
  publicKey: string,
  resolveTxt: (name: string) => Promise<string[][]> = (n) => dns.resolveTxt(n),
  opts: SendDomainDnsOptions & {
    resolveMx?: (name: string) => Promise<Array<{ exchange: string }>>;
  } = {},
): Promise<SendDomainCheck> {
  const cfg = mailServerConfig();
  const txt = async (name: string) => {
    try {
      return (await resolveTxt(name)).map((parts) => parts.join(''));
    } catch {
      return [] as string[];
    }
  };
  const requireSpf = opts.requireSpfInclude !== false;
  const spfRecords = (await txt(domain)).filter((r) =>
    /^v=spf1\b/i.test(r.trim()),
  );
  const spfRecord = spfRecords[0] || null;
  const spf =
    spfRecords.length === 1 &&
    (spfRecord!.includes(`include:${cfg.spfInclude}`) ||
      spfRecord!.includes(`ip4:${cfg.serverIpv4}`));
  const dkimRecords = await txt(`${selector}._domainkey.${domain}`);
  const dkim = dkimRecords.some((r) =>
    r.replace(/\s+/g, '').includes(`p=${publicKey}`),
  );
  const dmarcRecords = (await txt(`_dmarc.${domain}`)).filter((r) =>
    /^v=DMARC1\b/i.test(r.trim()),
  );
  let mailFrom: boolean | null = null;
  if (opts.ses) {
    const host = sesMailFromDomain(domain, opts.ses.mailFromSubdomain);
    const resolveMx = opts.resolveMx || ((n: string) => dns.resolveMx(n));
    let mx: Array<{ exchange: string }> = [];
    try {
      mx = await resolveMx(host);
    } catch {
      mx = [];
    }
    const mxOk = mx.some(
      (m) =>
        m.exchange.toLowerCase().replace(/\.$/, '') ===
        `feedback-smtp.${opts.ses!.region}.amazonses.com`,
    );
    const spfOk = (await txt(host)).some(
      (r) => /^v=spf1\b/i.test(r.trim()) && r.includes('include:amazonses.com'),
    );
    mailFrom = mxOk && spfOk;
  }
  const problems: string[] = [];
  if (requireSpf) {
    if (spfRecords.length > 1)
      problems.push('more than one SPF record — merge them into one');
    else if (!spf)
      problems.push(
        spfRecord
          ? `SPF found but without include:${cfg.spfInclude}`
          : 'no SPF record found',
      );
  } else if (spfRecords.length > 1) {
    problems.push('more than one SPF record — merge them into one');
  }
  if (!dkim)
    problems.push(
      `DKIM record ${selector}._domainkey.${domain} not found or different`,
    );
  const ok = (requireSpf ? spf : spfRecords.length <= 1) && dkim;
  const warnings: string[] = [];
  if (mailFrom === false)
    warnings.push(
      `bounce records (${sesMailFromDomain(domain, opts.ses!.mailFromSubdomain)}) not found yet`,
    );
  if (!dmarcRecords.length) warnings.push('no DMARC record (recommended)');
  return {
    ok,
    spf,
    dkim,
    spfRecord,
    dmarc: dmarcRecords.length > 0,
    dmarcRecord: dmarcRecords[0] || null,
    mailFrom,
    detail: [...problems, ...(ok ? warnings : [])].join('; ') || 'all good',
    checkedAt: new Date().toISOString(),
  };
}
