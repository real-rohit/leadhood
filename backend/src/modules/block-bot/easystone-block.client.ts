import { Injectable, Logger } from '@nestjs/common';
import type {
  BlockBotMediaItem,
  BlockBotOrgConfig,
} from './block-bot.types.js';

export type EasyStoneAddBlockResult =
  | {
      ok: true;
      messages: string;
      data: Record<string, any>;
      uploadedImages: Array<{ url?: string }>;
    }
  | {
      ok: false;
      messages: string;
      errors?: any;
      statusCode?: number;
      /** The whole upload reached EasyStone but no answer came back — the lot may still be saved. */
      maybeSaved?: boolean;
    };

export type EasyStoneProgress =
  | { phase: 'upload'; sentBytes: number; totalBytes: number }
  | { phase: 'processing'; waitedMs: number };

/** Give up only if EasyStone has not answered this long after the upload finished. */
const PROCESSING_WAIT_MS = 10 * 60_000;
const CHUNK = 64 * 1024;

@Injectable()
export class EasyStoneBlockClient {
  private readonly logger = new Logger(EasyStoneBlockClient.name);

  async addBlockDetails(
    config: BlockBotOrgConfig,
    fields: Record<string, string>,
    media: BlockBotMediaItem[],
    onProgress?: (p: EasyStoneProgress) => void,
  ): Promise<EasyStoneAddBlockResult> {
    const url = `${config.baseUrl}/add/block/details`;
    const form = new FormData();

    form.append('user_id', String(config.userId));
    form.append('form_type', fields.form_type || 'factory');
    form.append('stock_status', fields.stock_status || 'available');

    for (const [key, value] of Object.entries(fields)) {
      if (value == null || String(value).trim() === '') continue;
      if (key === 'form_type' || key === 'stock_status') continue;
      form.append(key, String(value));
    }

    if (!fields.collection_id) {
      form.append('collection_id', '1');
    }

    for (const item of media) {
      const buf = Buffer.from(item.base64, 'base64');
      const name = item.fileName || `block-${Date.now()}.jpg`;
      const mime = item.mimeType || 'image/jpeg';
      form.append(
        'image[]',
        new Blob([new Uint8Array(buf)], { type: mime }),
        name,
      );
    }

    // Encode the multipart body up front so the upload can be streamed in chunks and counted.
    const encoded = new Request('http://local/', {
      method: 'POST',
      body: form,
    });
    const contentType =
      encoded.headers.get('content-type') || 'multipart/form-data';
    const body = new Uint8Array(await encoded.arrayBuffer());
    const totalBytes = body.byteLength;

    // No fixed timeout on the upload (photos/videos take as long as they take). EasyStone keeps
    // working after the last byte, so we only stop waiting if it stays silent for 10 minutes.
    const ac = new AbortController();
    let uploadDone = false;
    let processingTimer: NodeJS.Timeout | undefined;
    let heartbeat: NodeJS.Timeout | undefined;
    let sent = 0;
    const startProcessingClock = () => {
      if (uploadDone) return;
      uploadDone = true;
      const started = Date.now();
      processingTimer = setTimeout(() => ac.abort(), PROCESSING_WAIT_MS);
      heartbeat = setInterval(
        () =>
          onProgress?.({ phase: 'processing', waitedMs: Date.now() - started }),
        15_000,
      );
      onProgress?.({ phase: 'processing', waitedMs: 0 });
    };
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent >= totalBytes) {
          controller.close();
          startProcessingClock();
          return;
        }
        const chunk = body.subarray(sent, Math.min(sent + CHUNK, totalBytes));
        sent += chunk.byteLength;
        controller.enqueue(chunk);
        onProgress?.({ phase: 'upload', sentBytes: sent, totalBytes });
      },
    });

    try {
      let res: Response;
      try {
        res = await fetch(url, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${config.sanctumToken}`,
            'Content-Type': contentType,
            'Content-Length': String(totalBytes),
          },
          body: stream,
          signal: ac.signal,
          duplex: 'half',
        } as RequestInit);
      } finally {
        clearTimeout(processingTimer);
        clearInterval(heartbeat);
      }

      const text = await res.text();
      let json: any;
      try {
        json = JSON.parse(text);
      } catch {
        this.logger.warn(
          `EasyStone non-JSON response ${res.status}: ${text.slice(0, 200)}`,
        );
        return {
          ok: false,
          messages: `EasyStone error (${res.status})`,
          statusCode: res.status,
        };
      }

      if (!res.ok || json?.status === false) {
        const msg =
          json?.messages ||
          (typeof json?.errors === 'string'
            ? json.errors
            : JSON.stringify(json?.errors || json)) ||
          `HTTP ${res.status}`;
        return {
          ok: false,
          messages: String(msg).slice(0, 500),
          errors: json?.errors,
          statusCode: res.status,
        };
      }

      return {
        ok: true,
        messages: String(json?.messages || 'Block added Successfully!'),
        data: (json?.data && typeof json.data === 'object'
          ? json.data
          : {}) as Record<string, any>,
        uploadedImages: Array.isArray(json?.uploaded_images)
          ? json.uploaded_images
          : [],
      };
    } catch (err: any) {
      clearTimeout(processingTimer);
      clearInterval(heartbeat);
      const aborted = err?.name === 'AbortError';
      this.logger.error(
        `EasyStone request failed after ${sent}/${totalBytes} bytes: ${aborted ? 'no answer' : err?.message}`,
      );
      return {
        ok: false,
        messages: aborted
          ? 'EasyStone did not answer after the upload'
          : err?.message || 'Failed to reach EasyStone API',
        maybeSaved: uploadDone,
      };
    }
  }

  /** Change a saved block: only the given fields change (`active`, `form_status` included). */
  async updateBlock(
    config: BlockBotOrgConfig,
    blockId: string | number,
    changes: Record<string, string | number>,
  ): Promise<{ ok: boolean; messages: string }> {
    return this.postJson(config, '/update/block/form', {
      block_id: blockId,
      ...changes,
    });
  }

  async deleteBlock(
    config: BlockBotOrgConfig,
    blockId: string | number,
  ): Promise<{ ok: boolean; messages: string }> {
    return this.postJson(config, '/delete/block', { block_id: blockId });
  }

  private async postJson(
    config: BlockBotOrgConfig,
    path: string,
    body: Record<string, unknown>,
  ): Promise<{ ok: boolean; messages: string }> {
    try {
      const res = await fetch(`${config.baseUrl}${path}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${config.sanctumToken}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(60_000),
      });
      const json = (await res.json().catch(() => null)) as {
        status?: boolean;
        messages?: unknown;
      } | null;
      const messages =
        typeof json?.messages === 'string'
          ? json.messages
          : `HTTP ${res.status}`;
      return { ok: res.ok && json?.status !== false, messages };
    } catch (err: any) {
      this.logger.error(`EasyStone ${path} failed: ${err?.message || err}`);
      return {
        ok: false,
        messages: err?.message || 'Failed to reach EasyStone API',
      };
    }
  }

  /**
   * Look a lot up in the EasyStone catalog search (the same index the catalog sync reads).
   * Used when EasyStone did not answer: the lot is often saved anyway.
   */
  async findLot(
    search: { searchUrl: string; apiKey: string },
    blockName: string,
    productName?: string,
  ): Promise<{ id: unknown; mediaCount: number } | null> {
    if (!blockName) return null;
    try {
      const res = await fetch(search.searchUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${search.apiKey}`,
        },
        body: JSON.stringify({ q: blockName, limit: 50 }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) return null;
      const data = (await res.json()) as { hits?: any[] };
      const norm = (v: unknown) =>
        (typeof v === 'string' || typeof v === 'number' ? String(v) : '')
          .trim()
          .toLowerCase();
      const hit = (data.hits || []).find(
        (h) =>
          norm(h.block_name) === norm(blockName) &&
          (!productName || norm(h.product_name) === norm(productName)),
      );
      return hit
        ? {
            id: hit.id ?? null,
            mediaCount: Array.isArray(hit.image) ? hit.image.length : 0,
          }
        : null;
    } catch (err: any) {
      this.logger.warn(`EasyStone lot lookup failed: ${err?.message || err}`);
      return null;
    }
  }
}
