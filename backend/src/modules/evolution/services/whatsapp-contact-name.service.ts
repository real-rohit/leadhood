import { Injectable, Logger } from '@nestjs/common';
import { EvolutionApiClient } from '../providers/evolution-api.client.js';
import { sanitizeWhatsAppProfileName } from '../../leads/utils/lead-name.util.js';

/**
 * Resolves a customer display name from Evolution contact store / profile API.
 * Used for outbound-first leads where webhook pushName is the agent, not the customer.
 */
@Injectable()
export class WhatsappContactNameService {
  private readonly logger = new Logger(WhatsappContactNameService.name);

  constructor(private readonly evolutionApi: EvolutionApiClient) {}

  /**
   * Best-effort lookup. Never throws — returns null when unknown / unavailable.
   */
  async resolveCustomerName(
    instanceName: string | null | undefined,
    customerPhone: string | null | undefined,
  ): Promise<string | null> {
    if (!instanceName || !customerPhone) return null;
    if (instanceName.startsWith('playground_')) return null;

    const digits = String(customerPhone).replace(/\D/g, '');
    if (digits.length < 8) return null;

    const remoteJids = this.candidateRemoteJids(digits);
    for (const remoteJid of remoteJids) {
      const contact = await this.evolutionApi.findContactByRemoteJid(
        instanceName,
        remoteJid,
      );
      const fromContact = sanitizeWhatsAppProfileName(contact?.pushName);
      if (fromContact) {
        this.logger.debug(
          `Resolved WA name via findContacts ${remoteJid}: ${fromContact}`,
        );
        return fromContact;
      }
    }

    for (const number of this.candidateNumbers(digits)) {
      const profile = await this.evolutionApi.fetchProfile(
        instanceName,
        number,
      );
      const fromProfile = sanitizeWhatsAppProfileName(profile?.name);
      if (fromProfile) {
        this.logger.debug(
          `Resolved WA name via fetchProfile ${number}: ${fromProfile}`,
        );
        return fromProfile;
      }
    }

    return null;
  }

  private candidateNumbers(digits: string): string[] {
    const out = [digits];
    if (digits.startsWith('91') && digits.length > 10) {
      out.push(digits.slice(2));
    } else if (digits.length === 10) {
      out.push(`91${digits}`);
    }
    return [...new Set(out)];
  }

  private candidateRemoteJids(digits: string): string[] {
    return this.candidateNumbers(digits).map(
      (n) => `${n}@s.whatsapp.net`,
    );
  }
}
