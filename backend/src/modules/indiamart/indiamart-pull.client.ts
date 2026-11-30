import { Injectable, Logger } from '@nestjs/common';
import axios from 'axios';
import { IndiamartLeadPayload } from './indiamart.types.js';

@Injectable()
export class IndiamartPullClient {
  private readonly logger = new Logger(IndiamartPullClient.name);
  private readonly baseUrl =
    'https://mapi.indiamart.com/wservce/crm/crmListing/v2/';

  /**
   * Fetch leads. Without start/end, IndiaMART returns since last access (or last 24h).
   * With start_time/end_time (IST, DD-MM-YYYYHH:MM:SS or DD-MON-YYYY), max span is 7 days.
   * Min interval between hits: 5 minutes.
   */
  async fetchLeads(
    apiKey: string,
    options?: { startTime?: string; endTime?: string },
  ): Promise<IndiamartLeadPayload[]> {
    const params: Record<string, string> = {
      glusr_crm_key: apiKey,
    };
    if (options?.startTime) params.start_time = options.startTime;
    if (options?.endTime) params.end_time = options.endTime;

    try {
      const response = await axios.get(this.baseUrl, {
        params,
        timeout: 30_000,
      });

      const data = response.data;
      if (Array.isArray(data)) {
        return data as IndiamartLeadPayload[];
      }
      // Errors come with RESPONSE: [] too (e.g. CODE 401 "CRM key has expired"), so check CODE first.
      if (data?.CODE && Number(data.CODE) !== 200) {
        const code = Number(data.CODE);
        const message =
          data.MESSAGE || data.ERROR_MESSAGE || data.STATUS || '';
        this.logger.warn(
          `IndiaMART pull non-200: CODE=${code} STATUS=${data.STATUS} MESSAGE=${message}`,
        );
        // Surface auth / rate-limit so callers don't treat it as "0 leads".
        if (code === 401 || code === 429) {
          const err: any = new Error(
            `IndiaMART pull failed (CODE=${code}): ${message}`,
          );
          err.indiamartCode = code;
          throw err;
        }
        return [];
      }
      if (Array.isArray(data?.RESPONSE)) {
        return data.RESPONSE as IndiamartLeadPayload[];
      }
      if (data?.RESPONSE && typeof data.RESPONSE === 'object' && !Array.isArray(data.RESPONSE)) {
        // Single lead wrapped
        if (data.RESPONSE.UNIQUE_QUERY_ID) {
          return [data.RESPONSE as IndiamartLeadPayload];
        }
      }
      this.logger.debug(
        `IndiaMART pull unexpected shape: ${JSON.stringify(data).slice(0, 300)}`,
      );
      return [];
    } catch (error: any) {
      this.logger.error(
        `IndiaMART pull failed: ${error?.response?.data ? JSON.stringify(error.response.data) : error.message}`,
      );
      throw error;
    }
  }
}
