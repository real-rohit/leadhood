import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { promises as dns } from 'dns';
import { promises as fs } from 'fs';
import nodemailer from 'nodemailer';
import { and, eq, or } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  emailAddresses,
  emailDomains,
} from '../../../core/database/schema/email.js';
import { StorageService } from '../../../infrastructure/storage/storage.service.js';
import { decryptSecret } from '../../mcp/mcp-crypto.util.js';
import {
  emailDomainOf,
  normalizeEmailAddress,
  stripPlusTag,
  unwrapMessageId,
  wrapMessageId,
} from '../utils/email-address.util.js';
import { mailServerConfig } from '../utils/mail-server-config.util.js';
import { sesErrorIsPermanent } from '../utils/ses.util.js';
import { SesService } from './ses.service.js';
import { EmailDeliverabilityService } from './email-deliverability.service.js';

export type MailAddress = { address: string; name?: string | null };

export type OutgoingAttachment =
  | { key: string; fileName: string; mimeType?: string }
  | { content: Buffer; fileName: string; mimeType?: string };

export type OutgoingMail = {
  from: MailAddress;
  to: MailAddress[];
  cc?: MailAddress[];
  replyTo?: MailAddress | null;
  subject: string;
  text: string;
  html?: string | null;
  inReplyTo?: string | null;
  references?: string[];
  attachments?: OutgoingAttachment[];
  headers?: Record<string, string>;
  /** Org the mail is sent for (caps, do-not-send list, rates). Default: the From domain's / address's org. */
  organizationId?: string | null;
};

export type RecipientResult = {
  address: string;
  ok: boolean;
  via: 'direct' | 'relay' | 'ses' | 'local' | 'log';
  error?: string;
  permanent?: boolean;
  /** SES MessageId (via = ses) */
  providerMessageId?: string;
};

export type SendResult = {
  messageId: string;
  ok: boolean;
  results: RecipientResult[];
};

/** Delivers a mail built here to one of our own mailboxes (no SMTP hop). Set by EmailInboundService. */
export type LocalDeliverFn = (params: {
  raw: Buffer;
  messageId: string;
  mail: OutgoingMail;
  recipients: string[];
}) => Promise<void>;

const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;

@Injectable()
export class EmailSenderService {
  private readonly logger = new Logger(EmailSenderService.name);
  private localDeliver: LocalDeliverFn | null = null;

  constructor(
    private readonly database: DatabaseService,
    private readonly storage: StorageService,
    private readonly ses: SesService,
    private readonly deliverability: EmailDeliverabilityService,
  ) {}

  setLocalDelivery(fn: LocalDeliverFn) {
    this.localDeliver = fn;
  }

  /**
   * Send one mail. Recipients on our own domains are delivered locally; the rest go
   * straight to their MX (DKIM-signed with the From domain's key), or via the relay.
   */
  async send(mail: OutgoingMail): Promise<SendResult> {
    const cfg = mailServerConfig();
    const fromAddr = normalizeEmailAddress(mail.from.address);
    if (!fromAddr) throw new Error(`Bad From address: ${mail.from.address}`);
    const fromDomain = emailDomainOf(fromAddr);
    const [domain] = await this.database.db
      .select()
      .from(emailDomains)
      .where(eq(emailDomains.domain, fromDomain))
      .limit(1);
    if (!domain || !domain.active) {
      throw new Error(
        `${fromDomain} is not an active mail domain here — cannot send as ${fromAddr}`,
      );
    }
    if (domain.sendOnly && !domain.verifiedAt) {
      throw new Error(
        `${fromDomain} is not verified yet — add its SPF and DKIM records first`,
      );
    }
    // Sub-domains of ours (e.g. a separate forwarding domain) sign with the main domain's
    // key: DKIM d=ventaiq.si aligns (relaxed) with From @<sub>.ventaiq.si, so DMARC passes.
    let signing = domain;
    if (fromDomain.endsWith(`.${cfg.platformDomain}`)) {
      const [platform] = await this.database.db
        .select()
        .from(emailDomains)
        .where(eq(emailDomains.domain, cfg.platformDomain))
        .limit(1);
      if (platform?.active) signing = platform;
    }

    const messageId = wrapMessageId(`${randomUUID()}@${cfg.mxHost}`);
    const attachments = await this.loadAttachments(mail.attachments || []);
    const all = [...mail.to, ...(mail.cc || [])]
      .map((r) => normalizeEmailAddress(r.address))
      .filter((a): a is string => !!a);
    const unique = [...new Set(all)];
    if (!unique.length) throw new Error('No valid recipients');

    const message: nodemailer.SendMailOptions = {
      messageId,
      from: { address: fromAddr, name: mail.from.name || '' },
      to: mail.to.map((r) => ({ address: r.address, name: r.name || '' })),
      cc: (mail.cc || []).map((r) => ({
        address: r.address,
        name: r.name || '',
      })),
      replyTo: mail.replyTo
        ? { address: mail.replyTo.address, name: mail.replyTo.name || '' }
        : undefined,
      subject: mail.subject,
      text: mail.text,
      html: mail.html || undefined,
      inReplyTo: mail.inReplyTo ? wrapMessageId(mail.inReplyTo) : undefined,
      references: mail.references?.length
        ? mail.references.map(wrapMessageId).join(' ')
        : undefined,
      attachments,
      headers: { 'X-Mailer': 'Leadhood', ...(mail.headers || {}) },
    };
    const organizationId =
      mail.organizationId ||
      domain.organizationId ||
      (await this.orgOfAddress(fromAddr));

    const dkim = {
      domainName: signing.domain,
      keySelector: signing.dkimSelector,
      privateKey: decryptSecret(signing.dkimPrivateKey) || '',
    };

    const local: string[] = [];
    let remote: string[] = [];
    for (const rcpt of unique) {
      ((await this.isLocalRecipient(rcpt)) ? local : remote).push(rcpt);
    }

    const results: RecipientResult[] = [];

    if (local.length) {
      const raw = await this.buildRaw(message, dkim);
      try {
        if (!this.localDeliver) throw new Error('local delivery not ready');
        await this.localDeliver({
          raw,
          messageId: unwrapMessageId(messageId),
          mail,
          recipients: local,
        });
        local.forEach((address) =>
          results.push({ address, ok: true, via: 'local' }),
        );
      } catch (err: any) {
        local.forEach((address) =>
          results.push({
            address,
            ok: false,
            via: 'local',
            error: err?.message || String(err),
          }),
        );
      }
    }

    // The org's do-not-send list (hard bounces, complaints, by hand) and its daily cap.
    if (remote.length && organizationId) {
      const blocked = await this.deliverability.suppressedAmong(
        organizationId,
        remote,
      );
      for (const [address, reason] of blocked) {
        results.push({
          address,
          ok: false,
          via: cfg.sendMode === 'ses' ? 'ses' : 'direct',
          permanent: true,
          error: `On the do-not-send list (${reason})`,
        });
      }
      remote = remote.filter((a) => !blocked.has(a));
    }
    let reserved = 0;
    if (remote.length && organizationId && cfg.sendMode !== 'log') {
      const quota = await this.deliverability.reserveDailyQuota(
        organizationId,
        remote.length,
      );
      if (!quota.ok) {
        remote.forEach((address) =>
          results.push({
            address,
            ok: false,
            via: cfg.sendMode === 'ses' ? 'ses' : 'direct',
            permanent: false,
            error: `Daily email limit reached (${quota.cap} a day). Try again tomorrow.`,
          }),
        );
        remote = [];
      } else reserved = remote.length;
    }
    const remoteResultsFrom = results.length;

    if (remote.length) {
      if (cfg.sendMode === 'log') {
        this.logger.log(
          `[EMAIL_SEND_MODE=log] ${fromAddr} → ${remote.join(', ')} "${mail.subject}" (${messageId})`,
        );
        remote.forEach((address) =>
          results.push({ address, ok: true, via: 'log' }),
        );
      } else if (cfg.sendMode === 'ses' && domain.relay?.mode !== 'always') {
        const relayUrl =
          (domain.relay?.url ? decryptSecret(domain.relay.url) : null) ||
          cfg.relayUrl;
        const viaSes = await this.viaSes(
          message,
          fromAddr,
          remote,
          organizationId,
        );
        const retryable = viaSes
          .filter((r) => !r.ok && !r.permanent)
          .map((r) => r.address);
        if (retryable.length && relayUrl) {
          this.logger.warn('SES send failed, trying relay');
          results.push(
            ...viaSes.filter((r) => r.ok || r.permanent),
            ...(await this.viaRelay(relayUrl, message, dkim, retryable)),
          );
        } else results.push(...viaSes);
      } else {
        const relayUrl =
          (domain.relay?.url ? decryptSecret(domain.relay.url) : null) ||
          cfg.relayUrl;
        const relayAlways =
          cfg.sendMode === 'relay' || domain.relay?.mode === 'always';
        if (relayAlways) {
          results.push(
            ...(await this.viaRelay(relayUrl, message, dkim, remote)),
          );
        } else {
          for (const [rcptDomain, rcpts] of groupByDomain(remote)) {
            const direct = await this.viaDirect(
              rcptDomain,
              rcpts,
              message,
              dkim,
              fromAddr,
            );
            const retryable = direct
              .filter((r) => !r.ok && !r.permanent)
              .map((r) => r.address);
            if (retryable.length && relayUrl) {
              this.logger.warn(
                `Direct send to ${rcptDomain} failed, trying relay`,
              );
              const relayed = await this.viaRelay(
                relayUrl,
                message,
                dkim,
                retryable,
              );
              results.push(
                ...direct.filter((r) => r.ok || r.permanent),
                ...relayed,
              );
            } else {
              results.push(...direct);
            }
          }
        }
      }
    }

    if (cfg.sendMode !== 'log') {
      const out = results.slice(remoteResultsFrom);
      const failed = out.filter((r) => !r.ok).length;
      if (organizationId && reserved && failed)
        await this.deliverability
          .releaseDailyQuota(organizationId, Math.min(failed, reserved))
          .catch(() => undefined);
      const ok = out.filter((r) => r.ok);
      for (const via of new Set(ok.map((r) => r.via))) {
        await this.deliverability
          .recordSent({
            organizationId,
            domain: fromDomain,
            recipients: ok.filter((r) => r.via === via).map((r) => r.address),
            messageId: unwrapMessageId(messageId),
            providerMessageId:
              ok.find((r) => r.via === via)?.providerMessageId || null,
            provider: via,
          })
          .catch((err) =>
            this.logger.warn(
              `Could not record sent mail: ${err?.message || err}`,
            ),
          );
      }
    }

    return {
      messageId: unwrapMessageId(messageId),
      ok: results.every((r) => r.ok),
      results,
    };
  }

  private async orgOfAddress(address: string): Promise<string | null> {
    const [row] = await this.database.db
      .select({ organizationId: emailAddresses.organizationId })
      .from(emailAddresses)
      .where(
        or(
          eq(emailAddresses.address, address),
          eq(emailAddresses.sourceAddress, address),
        ),
      )
      .limit(1);
    return row?.organizationId || null;
  }

  /** Amazon SES API (HTTPS, port 443). The identity signs with our DKIM key (BYODKIM). */
  private async viaSes(
    message: nodemailer.SendMailOptions,
    fromAddr: string,
    rcpts: string[],
    organizationId: string | null,
  ): Promise<RecipientResult[]> {
    if (!this.ses.enabled()) {
      return rcpts.map((address) => ({
        address,
        ok: false,
        via: 'ses',
        error: 'Amazon SES is not set up on this server (AWS_SES_REGION)',
      }));
    }
    try {
      // No DKIM here: SES adds the signature with the domain's key.
      const raw = await this.buildRaw(message, null);
      const providerMessageId = await this.ses.sendRaw({
        raw,
        from: fromAddr,
        recipients: rcpts,
        organizationId,
      });
      return rcpts.map((address) => ({
        address,
        ok: true,
        via: 'ses',
        providerMessageId,
      }));
    } catch (err: any) {
      const permanent = sesErrorIsPermanent(err);
      const error = `SES: ${err?.name ? `${err.name}: ` : ''}${err?.message || err}`;
      this.logger.warn(`SES send from ${fromAddr} failed: ${error}`);
      return rcpts.map((address) => ({
        address,
        ok: false,
        via: 'ses',
        permanent,
        error,
      }));
    }
  }

  /** Our own address (exists + active), so no SMTP hop is needed. */
  async isLocalRecipient(address: string): Promise<boolean> {
    const base = stripPlusTag(address);
    const [row] = await this.database.db
      .select({ id: emailAddresses.id })
      .from(emailAddresses)
      .innerJoin(emailDomains, eq(emailDomains.id, emailAddresses.domainId))
      .where(
        and(
          eq(emailAddresses.address, base),
          eq(emailAddresses.active, true),
          eq(emailDomains.active, true),
        ),
      )
      .limit(1);
    return Boolean(row);
  }

  private async viaDirect(
    rcptDomain: string,
    rcpts: string[],
    message: nodemailer.SendMailOptions,
    dkim: { domainName: string; keySelector: string; privateKey: string },
    fromAddr: string,
  ): Promise<RecipientResult[]> {
    const cfg = mailServerConfig();
    let hosts: Array<{ host: string; port: number }>;
    if (cfg.directMxOverride) {
      const [host, port] = cfg.directMxOverride.split(':');
      hosts = [{ host, port: Number(port || 25) }];
    } else {
      hosts = await resolveMxHosts(rcptDomain);
    }
    if (!hosts.length) {
      return rcpts.map((address) => ({
        address,
        ok: false,
        via: 'direct',
        permanent: true,
        error: `No mail server for ${rcptDomain}`,
      }));
    }
    let lastError = 'no MX reachable';
    for (const { host, port } of hosts) {
      const transport = nodemailer.createTransport({
        host,
        port,
        secure: false,
        name: cfg.mxHost,
        connectionTimeout: 15_000,
        greetingTimeout: 15_000,
        socketTimeout: 60_000,
        // Opportunistic STARTTLS: most MX use certs we can't pin; still encrypted.
        tls: { rejectUnauthorized: false, servername: host },
        dkim,
      } as any);
      try {
        const info = await transport.sendMail({
          ...message,
          envelope: { from: fromAddr, to: rcpts },
        });
        const rejected = new Set(
          (info.rejected || []).map((r: any) =>
            String(typeof r === 'string' ? r : r.address).toLowerCase(),
          ),
        );
        return rcpts.map((address) =>
          rejected.has(address)
            ? {
                address,
                ok: false,
                via: 'direct',
                permanent: true,
                error: String(info.response || 'rejected'),
              }
            : { address, ok: true, via: 'direct' },
        );
      } catch (err: any) {
        lastError = `${host}: ${err?.response || err?.message || err}`;
        const code = Number(err?.responseCode || 0);
        if (code >= 500 && code < 600) {
          // Permanent refusal (bad mailbox, policy) — another MX won't help.
          return rcpts.map((address) => ({
            address,
            ok: false,
            via: 'direct',
            permanent: true,
            error: lastError,
          }));
        }
        this.logger.warn(`Direct send via ${host} failed: ${lastError}`);
      } finally {
        transport.close();
      }
    }
    return rcpts.map((address) => ({
      address,
      ok: false,
      via: 'direct',
      permanent: false,
      error: lastError,
    }));
  }

  private async viaRelay(
    relayUrl: string | null,
    message: nodemailer.SendMailOptions,
    dkim: { domainName: string; keySelector: string; privateKey: string },
    rcpts: string[],
  ): Promise<RecipientResult[]> {
    if (!relayUrl) {
      return rcpts.map((address) => ({
        address,
        ok: false,
        via: 'relay',
        error: 'No relay configured',
      }));
    }
    const transport = nodemailer.createTransport(relayUrl, { dkim });
    try {
      const info = await transport.sendMail({
        ...message,
        envelope: { from: (message.from as any).address, to: rcpts },
      });
      const rejected = new Set(
        (info.rejected || []).map((r: any) => String(r).toLowerCase()),
      );
      return rcpts.map((address) =>
        rejected.has(address)
          ? {
              address,
              ok: false,
              via: 'relay',
              permanent: true,
              error: String(info.response || 'rejected'),
            }
          : { address, ok: true, via: 'relay' },
      );
    } catch (err: any) {
      const code = Number(err?.responseCode || 0);
      return rcpts.map((address) => ({
        address,
        ok: false,
        via: 'relay',
        permanent: code >= 500 && code < 600,
        error: String(err?.response || err?.message || err),
      }));
    } finally {
      transport.close();
    }
  }

  private async buildRaw(
    message: nodemailer.SendMailOptions,
    dkim: {
      domainName: string;
      keySelector: string;
      privateKey: string;
    } | null,
  ): Promise<Buffer> {
    const transport = nodemailer.createTransport({
      streamTransport: true,
      buffer: true,
      ...(dkim ? { dkim } : {}),
    } as any);
    const info: any = await transport.sendMail(message);
    return info.message as Buffer;
  }

  private async loadAttachments(list: OutgoingAttachment[]) {
    let total = 0;
    const out: Array<{
      filename: string;
      content: Buffer;
      contentType?: string;
    }> = [];
    for (const a of list) {
      let content: Buffer | null = null;
      let mimeType = a.mimeType;
      if ('content' in a) {
        content = a.content;
      } else {
        const obj = await this.storage.openObject(a.key);
        if (!obj) {
          this.logger.warn(`Attachment ${a.key} not found — skipped`);
          continue;
        }
        mimeType = mimeType || obj.mimeType;
        if (obj.buffer) content = obj.buffer;
        else if (obj.path) content = await fs.readFile(obj.path);
        else if (obj.stream) content = await streamToBuffer(obj.stream);
      }
      if (!content) continue;
      total += content.length;
      if (total > MAX_ATTACHMENT_BYTES) {
        throw new Error('Attachments are larger than 20 MB in total');
      }
      out.push({ filename: a.fileName, content, contentType: mimeType });
    }
    return out;
  }
}

export function groupByDomain(addresses: string[]): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const a of addresses) {
    const d = emailDomainOf(a);
    map.set(d, [...(map.get(d) || []), a]);
  }
  return map;
}

export async function resolveMxHosts(
  domain: string,
): Promise<Array<{ host: string; port: number }>> {
  try {
    const mx = await dns.resolveMx(domain);
    // RFC 7505 null MX ("." priority 0) = domain takes no mail.
    if (mx.length === 1 && (mx[0].exchange === '' || mx[0].exchange === '.'))
      return [];
    return mx
      .sort((a, b) => a.priority - b.priority)
      .map((m) => ({ host: m.exchange, port: 25 }));
  } catch (err: any) {
    if (err?.code === 'ENODATA' || err?.code === 'ENOTFOUND') {
      // No MX: RFC 5321 implicit MX = the domain's A record.
      try {
        await dns.resolve4(domain);
        return [{ host: domain, port: 25 }];
      } catch {
        return [];
      }
    }
    throw err;
  }
}

async function streamToBuffer(stream: NodeJS.ReadableStream): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream as any)
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return Buffer.concat(chunks);
}
