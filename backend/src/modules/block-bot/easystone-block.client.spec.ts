import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  EasyStoneBlockClient,
  type EasyStoneProgress,
} from './easystone-block.client.js';
import { easyStoneProgressText } from './group-progress.js';

describe('EasyStone upload', () => {
  let server: Server;
  let baseUrl: string;
  let received: { bytes: number; contentType: string; body: string } | null =
    null;

  beforeAll(async () => {
    server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const buf = Buffer.concat(chunks);
        received = {
          bytes: buf.length,
          contentType: String(req.headers['content-type']),
          body: buf.toString('latin1'),
        };
        // EasyStone keeps working after the upload — answer late.
        setTimeout(() => {
          res.setHeader('content-type', 'application/json');
          res.end(
            JSON.stringify({
              status: true,
              messages: 'Block added Successfully!',
              data: { id: 1650 },
            }),
          );
        }, 300);
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  it('streams the upload with progress and waits for the late answer', async () => {
    const photo = Buffer.alloc(300 * 1024, 7).toString('base64');
    const events: EasyStoneProgress[] = [];
    const res = await new EasyStoneBlockClient().addBlockDetails(
      { baseUrl, userId: 1, sanctumToken: 't' } as any,
      { product_name: 'Statuario Venato', block_name: '1001' },
      [{ base64: photo, mimeType: 'image/jpeg', fileName: 'a.jpg' }],
      (p) => events.push(p),
    );
    expect(res.ok).toBe(true);
    expect(res.ok && res.data.id).toBe(1650);
    expect(received?.contentType).toMatch(/^multipart\/form-data; boundary=/);
    expect(received?.body).toContain('name="block_name"');
    expect(received?.body).toContain('filename="a.jpg"');
    const uploads = events.filter((e) => e.phase === 'upload');
    expect(uploads.length).toBeGreaterThan(3);
    const last = uploads[uploads.length - 1] as Extract<
      EasyStoneProgress,
      { phase: 'upload' }
    >;
    expect(last.sentBytes).toBe(last.totalBytes);
    expect(received?.bytes).toBe(last.totalBytes);
    expect(events.some((e) => e.phase === 'processing')).toBe(true);
  });

  it('updates and deletes a block with JSON', async () => {
    const calls: Array<{ url: string; body: string; auth: string | null }> = [];
    const realFetch = global.fetch;
    global.fetch = (async (url: string, init: RequestInit) => {
      calls.push({
        url,
        body: String(init.body),
        auth: new Headers(init.headers).get('authorization'),
      });
      const ok = !String(init.body).includes('"block_id":999');
      return new Response(
        JSON.stringify(
          ok
            ? { status: true, messages: 'Block updated Successfully!' }
            : { status: false, messages: 'Block not found!' },
        ),
      );
    }) as any;
    try {
      const client = new EasyStoneBlockClient();
      const cfg = {
        baseUrl: 'https://es.test/api',
        userId: 1,
        sanctumToken: 'tok',
      } as any;
      expect(
        await client.updateBlock(cfg, 1646, { form_status: 'On Sold' }),
      ).toEqual({ ok: true, messages: 'Block updated Successfully!' });
      expect(await client.deleteBlock(cfg, 999)).toEqual({
        ok: false,
        messages: 'Block not found!',
      });
      expect(calls[0]).toEqual({
        url: 'https://es.test/api/update/block/form',
        body: '{"block_id":1646,"form_status":"On Sold"}',
        auth: 'Bearer tok',
      });
      expect(calls[1].url).toBe('https://es.test/api/delete/block');
    } finally {
      global.fetch = realFetch;
    }
  });

  it('writes the progress lines', () => {
    expect(
      easyStoneProgressText(
        { phase: 'upload', sentBytes: 1_150_000, totalBytes: 2_300_000 },
        2,
      ),
    ).toBe(
      '⏳ Uploading to Leadhood: ▓▓▓▓▓░░░░░ 50%\n2 photo/video · 1.1 / 2.3 MB',
    );
    expect(
      easyStoneProgressText({ phase: 'processing', waitedMs: 75_000 }, 2),
    ).toBe(
      '✅ Upload 100% done. Leadhood is saving the lot… (1 min 15s)',
    );
  });
});
