import { Injectable, Logger } from '@nestjs/common';
import { and, eq, inArray, isNotNull } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { emailSuppressions } from '../../../core/database/schema/email.js';
import { emailCampaignRecipients } from '../../../core/database/schema/email_marketing.js';

/**
 * The suppression check every campaign send goes through (bounces, complaints, manual blocks).
 *
 * Reads the org-level `email_suppressions` list (filled by the SES → SNS webhook and by owners in
 * Email settings, see EmailDeliverabilityService) plus the hard bounces this module saw itself.
 * EmailSenderService checks the same list again on every send.
 */
export interface EmailSuppressionCheck {
  /** Lower-case addresses of `emails` this org must not mail. */
  suppressed(organizationId: string, emails: string[]): Promise<Set<string>>;
  /** A hard bounce / complaint this module saw (direct / relay sends). */
  record(organizationId: string, email: string, reason: 'bounce' | 'complaint', detail?: string): Promise<void>;
}

export const EMAIL_SUPPRESSION_CHECK = Symbol('EMAIL_SUPPRESSION_CHECK');

@Injectable()
export class DefaultEmailSuppressionCheck implements EmailSuppressionCheck {
  private readonly logger = new Logger(DefaultEmailSuppressionCheck.name);

  constructor(private readonly database: DatabaseService) {}

  async suppressed(organizationId: string, emails: string[]): Promise<Set<string>> {
    const out = new Set<string>();
    const all = [...new Set(emails.map((e) => e.trim().toLowerCase()).filter(Boolean))];
    for (let i = 0; i < all.length; i += 1000) {
      const chunk = all.slice(i, i + 1000);
      const [bounced, blocked] = await Promise.all([
        this.database.db
          .selectDistinct({ email: emailCampaignRecipients.email })
          .from(emailCampaignRecipients)
          .where(
            and(
              eq(emailCampaignRecipients.organizationId, organizationId),
              inArray(emailCampaignRecipients.email, chunk),
              isNotNull(emailCampaignRecipients.bouncedAt),
            ),
          ),
        this.database.db
          .select({ address: emailSuppressions.address })
          .from(emailSuppressions)
          .where(
            and(
              eq(emailSuppressions.organizationId, organizationId),
              inArray(emailSuppressions.address, chunk),
            ),
          ),
      ]);
      bounced.forEach((r) => out.add(r.email.toLowerCase()));
      blocked.forEach((r) => out.add(r.address.toLowerCase()));
    }
    return out;
  }

  async record(organizationId: string, email: string, reason: 'bounce' | 'complaint', detail?: string): Promise<void> {
    try {
      await this.database.db
        .insert(emailSuppressions)
        .values({ organizationId, address: email.trim().toLowerCase(), reason, detail: detail ?? null })
        .onConflictDoNothing();
    } catch (err: any) {
      this.logger.warn(`email_suppressions write failed (${detail || reason}): ${err?.message || err}`);
    }
  }
}
