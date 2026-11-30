import { BadRequestException } from '@nestjs/common';

export const VASTU_IMAGE_MAX_BYTES = 20 * 1024 * 1024;
export const VASTU_IMAGE_KINDS = ['plan', 'floor', 'thumb'] as const;
export type VastuImageKind = (typeof VASTU_IMAGE_KINDS)[number];

const IMAGE_MIMES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

/**
 * Base64 (optionally a data: URL) → buffer + MIME, checked by the file's own magic bytes,
 * not by what the client claims. Throws BadRequestException with a plain message.
 */
export function decodeVastuImage(input: string): { buffer: Buffer; mimeType: string; ext: string } {
  const raw = String(input || '');
  const b64 = (raw.includes(';base64,') ? raw.slice(raw.indexOf(';base64,') + 8) : raw).replace(/\s/g, '');
  if (!b64 || b64.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(b64)) {
    throw new BadRequestException('Image must be base64');
  }
  if ((b64.length / 4) * 3 > VASTU_IMAGE_MAX_BYTES + 3) {
    throw new BadRequestException('Image is larger than 20 MB');
  }
  const buffer = Buffer.from(b64, 'base64');
  const mimeType = sniffImageMime(buffer);
  if (!mimeType) throw new BadRequestException('Only JPEG, PNG or WebP images are allowed');
  return { buffer, mimeType, ext: IMAGE_MIMES[mimeType] };
}

export function sniffImageMime(buf: Buffer): string | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

/** File name inside vastu/{org}/{project}/: plan.jpg, floor-2.png, thumb.jpg. */
export function vastuImageFileName(kind: VastuImageKind, index: number, ext: string): string {
  return kind === 'floor' ? `floor-${index}.${ext}` : `${kind}.${ext}`;
}

/** "lat,lng|lat,lng" (Roads API format) → validated points; at most 100 (the API limit). */
export function parseRoadPoints(points: string): Array<{ lat: number; lng: number }> {
  const parts = String(points || '').split('|').filter(Boolean);
  if (!parts.length || parts.length > 100) throw new BadRequestException('Send 1 to 100 points');
  return parts.map((p) => {
    const [lat, lng] = p.split(',').map(Number);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      throw new BadRequestException('Bad point: ' + p.slice(0, 40));
    }
    return { lat, lng };
  });
}

const STORAGE_KEY_RE = /^(vastu|products)\//;

/**
 * Editor state for the public share view: storage keys (they carry the organization id and need login)
 * become null, and list entries that were only a stored file (e.g. a made object's texture) are dropped.
 */
export function publicVastuState(state: unknown): Record<string, unknown> {
  const scrub = (v: unknown): unknown => {
    if (typeof v === 'string') return STORAGE_KEY_RE.test(v) ? null : v;
    if (Array.isArray(v)) {
      return v
        .filter((x) => !(x && typeof x === 'object' && !Array.isArray(x) && typeof (x as { key?: unknown }).key === 'string' && STORAGE_KEY_RE.test((x as { key: string }).key)))
        .map(scrub);
    }
    if (v && typeof v === 'object') {
      return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, scrub(x)]));
    }
    return v;
  };
  const out = scrub(state ?? {});
  return out && typeof out === 'object' && !Array.isArray(out) ? (out as Record<string, unknown>) : {};
}

/** Small in-memory TTL cache (roads / geocode answers do not change within an hour). */
export class TtlCache<T> {
  private readonly map = new Map<string, { at: number; value: T }>();
  constructor(private readonly ttlMs: number, private readonly max = 500) {}

  get(key: string): T | undefined {
    const hit = this.map.get(key);
    if (!hit) return undefined;
    if (Date.now() - hit.at > this.ttlMs) {
      this.map.delete(key);
      return undefined;
    }
    return hit.value;
  }

  set(key: string, value: T): void {
    if (this.map.size >= this.max) this.map.delete(this.map.keys().next().value as string);
    this.map.set(key, { at: Date.now(), value });
  }
}
