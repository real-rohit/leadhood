import type { ProspectFilters } from '../../../core/database/schema/prospecting.js';
import {
  apolloSearchQuery,
  enrichedFromApollo,
  ENRICH_BATCH,
  searchPersonFromApollo,
  type EnrichedPerson,
  type SearchPerson,
} from '../prospecting.util.js';
import { ProviderError, providerErrorFor } from './provider-error.js';

const BASE = 'https://api.apollo.io/api/v1';
const TIMEOUT_MS = 30_000;

type FetchFn = typeof fetch;

/**
 * Apollo.io with the org's own API key. Search (People API Search) costs no credits and gives no
 * emails; enrichment (Bulk People Enrichment, up to 10 people) costs about one credit per person
 * found. Personal emails and phone numbers are never asked for.
 */
export class ApolloClient {
  constructor(
    private readonly apiKey: string,
    private readonly fetchFn: FetchFn = fetch,
  ) {}

  private async post(path: string, body?: unknown): Promise<any> {
    let res: Response;
    try {
      res = await this.fetchFn(`${BASE}${path}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'Cache-Control': 'no-cache',
          'x-api-key': this.apiKey,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err: any) {
      throw new ProviderError('failed', `Apollo not reachable: ${err?.message || err}`);
    }
    const text = await res.text();
    if (!res.ok) throw providerErrorFor(res.status, text);
    try {
      return JSON.parse(text);
    } catch {
      throw new ProviderError('failed', 'Apollo sent an answer that is not JSON');
    }
  }

  /** One page of people matching the filters, and how many match in all. */
  async search(
    filters: ProspectFilters,
    page: number,
    perPage: number,
  ): Promise<{ total: number; people: SearchPerson[] }> {
    const data = await this.post(`/mixed_people/api_search?${apolloSearchQuery(filters, page, perPage)}`);
    const people = (Array.isArray(data?.people) ? data.people : [])
      .map(searchPersonFromApollo)
      .filter((p: SearchPerson | null): p is SearchPerson => !!p);
    const total = Number(data?.total_entries ?? data?.pagination?.total_entries ?? 0);
    return { total: Number.isFinite(total) ? total : 0, people };
  }

  /** Full name, work email and profile for up to 10 people found by search (by provider id). */
  async enrich(refs: string[]): Promise<EnrichedPerson[]> {
    const ids = refs.slice(0, ENRICH_BATCH);
    if (!ids.length) return [];
    const data = await this.post(
      '/people/bulk_match?reveal_personal_emails=false&reveal_phone_number=false',
      { details: ids.map((id) => ({ id })) },
    );
    return (Array.isArray(data?.matches) ? data.matches : [])
      .map(enrichedFromApollo)
      .filter((p: EnrichedPerson | null): p is EnrichedPerson => !!p);
  }
}
