import { Injectable, Logger } from '@nestjs/common';
import {
  CreateEmailIdentityCommand,
  DeleteEmailIdentityCommand,
  GetEmailIdentityCommand,
  PutEmailIdentityDkimSigningAttributesCommand,
  PutEmailIdentityMailFromAttributesCommand,
  SESv2Client,
  SendEmailCommand,
} from '@aws-sdk/client-sesv2';
import { eq } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { emailDomains } from '../../../core/database/schema/email.js';
import { decryptSecret } from '../../mcp/mcp-crypto.util.js';
import { sesConfig } from '../utils/mail-server-config.util.js';
import {
  sesDkimPrivateKey,
  sesMailFromDomain,
  sesStatusFromIdentity,
  type SesStatus,
} from '../utils/ses.util.js';

/** The part of SESv2Client we use (a fake in specs). */
export type SesClientLike = { send(command: any): Promise<any> };

const isNotFound = (err: any) =>
  err?.name === 'NotFoundException' ||
  Number(err?.$metadata?.httpStatusCode) === 404;

/**
 * Amazon SES (SESv2 API over HTTPS). Each tenant send domain is an SES email identity signed
 * with OUR existing DKIM key + selector (BYODKIM), so the DKIM TXT the tenant already published
 * stays valid; a custom MAIL FROM (bounce.<domain>) makes SPF align for DMARC.
 */
@Injectable()
export class SesService {
  private readonly logger = new Logger(SesService.name);
  private client: SesClientLike | null = null;

  constructor(private readonly database: DatabaseService) {}

  /** Specs: plug a fake client in. */
  setClient(client: SesClientLike | null) {
    this.client = client;
  }

  enabled(): boolean {
    return sesConfig().enabled || !!this.client;
  }

  private sdk(): SesClientLike {
    if (this.client) return this.client;
    const cfg = sesConfig();
    if (!cfg.region)
      throw new Error('Amazon SES is not set up (AWS_SES_REGION)');
    this.client = new SESv2Client({
      region: cfg.region,
      maxAttempts: 4, // throttling / 5xx are retried with backoff by the SDK
      ...(cfg.accessKeyId && cfg.secretAccessKey
        ? {
            credentials: {
              accessKeyId: cfg.accessKeyId,
              secretAccessKey: cfg.secretAccessKey,
            },
          }
        : {}),
    });
    return this.client;
  }

  /** Create (or update) the identity with BYODKIM and the custom MAIL FROM, then read its state. */
  async ensureIdentity(input: {
    domain: string;
    selector: string;
    privateKeyPem: string;
  }): Promise<SesStatus> {
    const cfg = sesConfig();
    const signing = {
      DomainSigningSelector: input.selector,
      DomainSigningPrivateKey: sesDkimPrivateKey(input.privateKeyPem),
    };
    try {
      await this.sdk().send(
        new CreateEmailIdentityCommand({
          EmailIdentity: input.domain,
          DkimSigningAttributes: signing,
          ...(cfg.configurationSet
            ? { ConfigurationSetName: cfg.configurationSet }
            : {}),
        }),
      );
    } catch (err: any) {
      if (err?.name !== 'AlreadyExistsException') throw err;
      // Exists (re-add, or the key was rotated): make SES sign with our current key.
      await this.sdk().send(
        new PutEmailIdentityDkimSigningAttributesCommand({
          EmailIdentity: input.domain,
          SigningAttributesOrigin: 'EXTERNAL',
          SigningAttributes: signing,
        }),
      );
    }
    await this.sdk().send(
      new PutEmailIdentityMailFromAttributesCommand({
        EmailIdentity: input.domain,
        MailFromDomain: sesMailFromDomain(input.domain, cfg.mailFromSubdomain),
        // Until the MAIL FROM records are in, SES still sends (from amazonses.com).
        BehaviorOnMxFailure: 'USE_DEFAULT_VALUE',
      }),
    );
    return this.status(input.domain);
  }

  async status(domain: string): Promise<SesStatus> {
    try {
      const res = await this.sdk().send(
        new GetEmailIdentityCommand({ EmailIdentity: domain }),
      );
      return sesStatusFromIdentity(res);
    } catch (err: any) {
      if (isNotFound(err)) return sesStatusFromIdentity(null);
      throw err;
    }
  }

  async deleteIdentity(domain: string): Promise<void> {
    try {
      await this.sdk().send(
        new DeleteEmailIdentityCommand({ EmailIdentity: domain }),
      );
    } catch (err: any) {
      if (!isNotFound(err)) throw err;
    }
  }

  /** Send one raw MIME mail (no DKIM of ours: SES signs with the identity's key). Returns the SES MessageId. */
  async sendRaw(input: {
    raw: Buffer;
    from: string;
    recipients: string[];
    organizationId?: string | null;
  }): Promise<string> {
    const cfg = sesConfig();
    const res = await this.sdk().send(
      new SendEmailCommand({
        FromEmailAddress: input.from,
        Destination: { ToAddresses: input.recipients },
        Content: { Raw: { Data: input.raw } },
        ...(cfg.configurationSet
          ? { ConfigurationSetName: cfg.configurationSet }
          : {}),
        ...(input.organizationId
          ? { EmailTags: [{ Name: 'org', Value: input.organizationId }] }
          : {}),
      }),
    );
    return String(res?.MessageId || '');
  }

  /**
   * Register / refresh the domain in Amazon SES (BYODKIM with our key + MAIL FROM) and keep
   * its state. Never throws: SES being down must not block adding or checking a domain.
   */
  async syncDomain(
    row: typeof emailDomains.$inferSelect,
    create: boolean,
  ): Promise<typeof emailDomains.$inferSelect> {
    if (!this.enabled()) return row;
    const prev = row.sesStatus as SesStatus | null;
    const mustCreate =
      create || !prev || prev.state === 'not_created' || prev.state === 'error';
    const res = await this.safe('identity sync', async () => {
      if (!mustCreate) {
        const st = await this.status(row.domain);
        if (st.state !== 'not_created') return st;
      }
      return this.ensureIdentity({
        domain: row.domain,
        selector: row.dkimSelector,
        privateKeyPem: decryptSecret(row.dkimPrivateKey) || '',
      });
    });
    const sesStatus: SesStatus =
      'error' in res
        ? {
            state: 'error',
            dkim: prev?.dkim ?? null,
            mailFrom: prev?.mailFrom ?? null,
            mailFromDomain: prev?.mailFromDomain ?? null,
            verifiedForSending: false,
            error: res.error,
            syncedAt: new Date().toISOString(),
          }
        : res;
    const [updated] = await this.database.db
      .update(emailDomains)
      .set({ sesStatus, updatedAt: new Date() })
      .where(eq(emailDomains.id, row.id))
      .returning();
    return updated || { ...row, sesStatus };
  }

  /** Best effort: never fails the caller (domain add / delete must work without SES). */
  async safe<T>(
    what: string,
    fn: () => Promise<T>,
  ): Promise<T | { error: string }> {
    try {
      return await fn();
    } catch (err: any) {
      const error = `${err?.name || 'Error'}: ${err?.message || err}`;
      this.logger.warn(`SES ${what} failed: ${error}`);
      return { error };
    }
  }
}
