import axios from 'axios';
import { IndiamartPullClient } from './indiamart-pull.client.js';

jest.mock('axios');

describe('IndiamartPullClient.fetchLeads', () => {
  const client = new IndiamartPullClient();
  const get = axios.get as jest.Mock;

  it('throws on an expired key even though RESPONSE is an empty list', async () => {
    get.mockResolvedValue({
      data: {
        CODE: 401,
        STATUS: 'FAILURE',
        MESSAGE: 'CRM key that you are using has expired. Kindly generate the new CRM key.',
        TOTAL_RECORDS: 0,
        RESPONSE: [],
      },
    });
    await expect(client.fetchLeads('k')).rejects.toThrow(/expired/);
  });

  it('returns the leads on CODE 200', async () => {
    get.mockResolvedValue({
      data: { CODE: 200, STATUS: 'SUCCESS', RESPONSE: [{ UNIQUE_QUERY_ID: 'q1' }] },
    });
    await expect(client.fetchLeads('k')).resolves.toEqual([{ UNIQUE_QUERY_ID: 'q1' }]);
  });

  it('treats "no leads" (CODE 204) as an empty pull', async () => {
    get.mockResolvedValue({ data: { CODE: 204, STATUS: 'SUCCESS', RESPONSE: [] } });
    await expect(client.fetchLeads('k')).resolves.toEqual([]);
  });
});
