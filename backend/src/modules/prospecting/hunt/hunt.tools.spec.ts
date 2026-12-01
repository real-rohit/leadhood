import { HuntToolbox, SCRAPINGDOG_DOWN, type HuntRepo } from './hunt.tools.js';
import { ProviderError } from '../providers/provider-error.js';

const repo = { companyCount: async () => 0 } as unknown as HuntRepo;

describe('HuntToolbox', () => {
  it('reports one network failure to the agent, and stops the hunt after three in a row', async () => {
    const sd: any = { mapsSearch: async () => { throw new ProviderError('failed', 'Scrapingdog not reachable (google_maps)'); } };
    const tb = new HuntToolbox(sd, repo, { country: 'in', maxCompanies: 10 });
    const first = await tb.run('google_maps_search', { query: 'skincare Jaipur', page: 0 });
    expect(first.isError).toBe(true);
    await tb.run('google_maps_search', { query: 'skincare Jaipur', page: 0 });
    await expect(tb.run('google_maps_search', { query: 'skincare Jaipur', page: 0 })).rejects.toThrow(SCRAPINGDOG_DOWN);
  });

  it('stops at once on a bad key or no credits', async () => {
    const sd: any = { mapsSearch: async () => { throw new ProviderError('no_credits', 'Out of credits'); } };
    const tb = new HuntToolbox(sd, repo, { country: 'in', maxCompanies: 10 });
    await expect(tb.run('google_maps_search', { query: 'q', page: 0 })).rejects.toMatchObject({ code: 'no_credits' });
  });
});
