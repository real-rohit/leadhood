/**
 * Server-Sent Events wire reader for the AI Agent streams (CONTRACT §3). Pure: no DOM, no fetch.
 */

export type SseFrame = { event: string; data: string };

/** Incremental SSE parser: feed text chunks, get whole frames back. Comments are skipped. */
export class SseParser {
  private buffer = '';

  push(chunk: string): SseFrame[] {
    this.buffer += chunk.replace(/\r\n?/g, '\n');
    const frames: SseFrame[] = [];
    let cut = this.buffer.indexOf('\n\n');
    while (cut >= 0) {
      const raw = this.buffer.slice(0, cut);
      this.buffer = this.buffer.slice(cut + 2);
      const frame = parseFrame(raw);
      if (frame) frames.push(frame);
      cut = this.buffer.indexOf('\n\n');
    }
    return frames;
  }
}

export function parseFrame(raw: string): SseFrame | null {
  let event = 'message';
  const data: string[] = [];
  for (const line of raw.split('\n')) {
    if (!line || line.startsWith(':')) continue;
    const colon = line.indexOf(':');
    const field = colon < 0 ? line : line.slice(0, colon);
    let value = colon < 0 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'event') event = value;
    else if (field === 'data') data.push(value);
  }
  return data.length ? { event, data: data.join('\n') } : null;
}
