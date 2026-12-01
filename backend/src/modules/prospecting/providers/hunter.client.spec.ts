import { HunterClient } from './hunter.client.js';
import { ProviderError } from './provider-error.js';

const answer = (status: number, body: unknown = {}) =>
  ({ status, ok: status >= 200 && status < 300, text: async () => JSON.stringify(body) }) as Response;

describe('HunterClient', () => {
  const noWait = async () => {};
  it('maps Hunter statuses', async () => {
    const cases: Array<[unknown, string]> = [
      [{ data: { status: 'valid', result: 'deliverable' } }, 'valid'],
      [{ data: { status: 'accept_all', result: 'risky' } }, 'risky'],
      [{ data: { status: 'webmail', result: 'deliverable' } }, 'valid'],
      [{ data: { status: 'webmail', result: 'undeliverable' } }, 'invalid'],
      [{ data: { status: 'disposable' } }, 'invalid'],
      [{ data: { status: 'invalid', result: 'undeliverable' } }, 'invalid'],
      [{ data: { status: 'unknown', result: 'risky' } }, 'unknown'],
    ];
    for (const [body, want] of cases) {
      const c = new HunterClient('k', async () => answer(200, body), noWait);
      await expect(c.check('a@b.com')).resolves.toBe(want);
    }
  });

  it('sends the key and email as query parameters', async () => {
    const urls: string[] = [];
    const c = new HunterClient('secret', async (u: any) => (urls.push(String(u)), answer(200, { data: { status: 'valid' } })), noWait);
    await c.check('ravi@acme.in');
    expect(urls[0]).toBe('https://api.hunter.io/v2/email-verifier?email=ravi%40acme.in&api_key=secret');
  });

  it('asks again while the check is running (202), then gives up for a later retry', async () => {
    let n = 0;
    const later = new HunterClient('k', async () => (++n < 3 ? answer(202) : answer(200, { data: { status: 'valid' } })), noWait);
    await expect(later.check('a@b.com')).resolves.toBe('valid');
    const never = new HunterClient('k', async () => answer(202), noWait);
    await expect(never.check('a@b.com')).rejects.toMatchObject({ code: 'rate_limited' });
  });

  it("uses Hunter's own codes: 403 slow down, 429 out of credits, 451 opted out, 222 unknown", async () => {
    const code = async (status: number) => new HunterClient('k', async () => answer(status), noWait).check('a@b.com');
    await expect(code(401)).rejects.toMatchObject({ code: 'bad_key' });
    await expect(code(403)).rejects.toMatchObject({ code: 'rate_limited' });
    await expect(code(429)).rejects.toMatchObject({ code: 'no_credits' });
    await expect(code(500)).rejects.toBeInstanceOf(ProviderError);
    await expect(code(451)).resolves.toBe('opted_out');
    await expect(code(222)).resolves.toBe('unknown');
  });
});
