/**
 * A small, safe zip reader for skill uploads. No package and nothing executed: it reads the central
 * directory, refuses what it does not understand and keeps only text and image files.
 *
 * - Methods 0 (stored) and 8 (deflate) only; encrypted, zip64, multi-disk and symlink entries are refused.
 * - Limits on the number of entries, each file and the total unpacked size. Inflate runs with
 *   maxOutputLength, so a zip bomb stops at the limit; the unpacked size must match the header.
 * - Paths: no absolute paths, `..`, backslashes, drive letters or NUL. `__MACOSX/` and dot files
 *   are skipped; one shared top folder is stripped.
 * - Kept: .md / .txt / .json (UTF-8), PNG / JPEG / WebP images checked by their magic bytes, and
 *   SVG as raw bytes for the service to turn into a PNG (an SVG itself is never stored or served).
 */
import { inflateRawSync } from 'node:zlib';
import * as zlib from 'node:zlib';
import { SKILL_LIMITS } from './studio-skill.types.js';

export interface ZipLimits {
  maxZipBytes: number;
  maxEntries: number;
  maxTextBytes: number;
  maxImageBytes: number;
  maxTotalBytes: number;
}

export const DEFAULT_ZIP_LIMITS: ZipLimits = {
  maxZipBytes: 25 * 1024 * 1024,
  maxEntries: SKILL_LIMITS.zipEntries,
  maxTextBytes: SKILL_LIMITS.textFileBytes,
  maxImageBytes: SKILL_LIMITS.imageBytes,
  maxTotalBytes: SKILL_LIMITS.totalUnpackedBytes,
};

export interface ZipTextFile {
  path: string;
  text: string;
}
export interface ZipImageFile {
  path: string;
  mime: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/svg+xml';
  data: Buffer;
}
export interface ZipSkipped {
  path: string;
  reason: string;
}
export interface ZipReadResult {
  texts: ZipTextFile[];
  images: ZipImageFile[];
  skipped: ZipSkipped[];
}

export class SkillZipError extends Error {}

const EOCD = 0x06054b50;
const CEN = 0x02014b50;
const LOC = 0x04034b50;

export function isZip(buf: Buffer): boolean {
  return buf.length >= 4 && buf.readUInt32LE(0) === LOC;
}

/** Image type from the first bytes, or null. */
export function imageMimeOf(
  data: Buffer,
): 'image/png' | 'image/jpeg' | 'image/webp' | null {
  if (
    data.length >= 8 &&
    data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  )
    return 'image/png';
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff)
    return 'image/jpeg';
  if (
    data.length >= 12 &&
    data.subarray(0, 4).toString('latin1') === 'RIFF' &&
    data.subarray(8, 12).toString('latin1') === 'WEBP'
  )
    return 'image/webp';
  return null;
}

/** A path from inside the zip, made safe, or null when it must be refused. */
export function safeZipPath(raw: string): string | null {
  if (!raw || raw.includes('\0') || raw.includes('\\')) return null;
  if (raw.startsWith('/') || /^[A-Za-z]:/.test(raw)) return null;
  const parts = raw.split('/').filter((p) => p !== '' && p !== '.');
  if (!parts.length || parts.some((p) => p === '..')) return null;
  if (parts.join('/').length > 300) return null;
  return parts.join('/');
}

/** Strips control characters (keeps tab / newline) and a UTF-8 BOM. */
export function cleanText(buf: Buffer): string {
  return buf
    .toString('utf8')
    .replace(/^﻿/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
}

function findEocd(buf: Buffer): number {
  const stop = Math.max(0, buf.length - 22 - 0xffff);
  for (let i = buf.length - 22; i >= stop; i--) {
    if (buf.readUInt32LE(i) === EOCD) return i;
  }
  return -1;
}

const crc32: ((d: Buffer) => number) | null =
  typeof (zlib as unknown as { crc32?: unknown }).crc32 === 'function'
    ? ((zlib as unknown as { crc32: (d: Buffer) => number }).crc32)
    : null;

export function readSkillZip(
  buf: Buffer,
  limits: ZipLimits = DEFAULT_ZIP_LIMITS,
): ZipReadResult {
  if (!Buffer.isBuffer(buf) || !buf.length) throw new SkillZipError('The file is empty.');
  if (buf.length > limits.maxZipBytes)
    throw new SkillZipError(
      `The zip is larger than ${Math.round(limits.maxZipBytes / 1024 / 1024)} MB.`,
    );
  if (!isZip(buf)) throw new SkillZipError('This is not a zip file.');
  const eocd = findEocd(buf);
  if (eocd < 0) throw new SkillZipError('The zip file is damaged (no end record).');
  const diskNo = buf.readUInt16LE(eocd + 4);
  const cdDisk = buf.readUInt16LE(eocd + 6);
  const count = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (diskNo !== 0 || cdDisk !== 0)
    throw new SkillZipError('Zips split over several files are not supported.');
  if (count === 0xffff || cdOffset === 0xffffffff)
    throw new SkillZipError('Zip64 archives are not supported. Zip the folder again.');
  if (count > limits.maxEntries)
    throw new SkillZipError(`The zip has more than ${limits.maxEntries} files.`);
  if (cdOffset + cdSize > eocd) throw new SkillZipError('The zip file is damaged.');

  type Entry = { name: string; method: number; comp: number; size: number; crc: number; local: number; isDir: boolean; link: boolean; flags: number };
  const entries: Entry[] = [];
  let p = cdOffset;
  for (let i = 0; i < count; i++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== CEN)
      throw new SkillZipError('The zip file is damaged (directory).');
    const madeBy = buf.readUInt16LE(p + 4) >> 8;
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const comp = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const ext = buf.readUInt32LE(p + 38);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    const mode = madeBy === 3 ? (ext >>> 16) & 0xf000 : 0;
    entries.push({
      name,
      method,
      comp,
      size,
      crc,
      local,
      flags,
      isDir: name.endsWith('/'),
      link: mode === 0xa000,
    });
    p += 46 + nameLen + extraLen + commentLen;
  }

  // One shared top folder (my-skill/SKILL.md) is stripped.
  const files = entries.filter((e) => !e.isDir);
  const tops = new Set(
    files
      .map((e) => safeZipPath(e.name))
      .filter((n): n is string => !!n && !n.startsWith('__MACOSX/'))
      .map((n) => (n.includes('/') ? n.split('/')[0] : '')),
  );
  const strip = tops.size === 1 && ![...tops][0] ? '' : tops.size === 1 ? `${[...tops][0]}/` : '';

  const out: ZipReadResult = { texts: [], images: [], skipped: [] };
  let total = 0;
  for (const e of files) {
    const safe = safeZipPath(e.name);
    if (!safe) throw new SkillZipError(`Unsafe file path in the zip: ${e.name.slice(0, 120)}`);
    if (safe.startsWith('__MACOSX/')) continue;
    const path = strip && safe.startsWith(strip) ? safe.slice(strip.length) : safe;
    const base = path.split('/').pop() ?? '';
    if (base.startsWith('.') || path.split('/').some((seg) => seg.startsWith('.'))) {
      out.skipped.push({ path, reason: 'hidden file' });
      continue;
    }
    if (e.link) {
      out.skipped.push({ path, reason: 'link' });
      continue;
    }
    if (e.flags & 0x1) throw new SkillZipError('Encrypted zips are not supported.');
    if (e.comp === 0xffffffff || e.size === 0xffffffff)
      throw new SkillZipError('Zip64 archives are not supported. Zip the folder again.');
    const lower = base.toLowerCase();
    const isText = /\.(md|markdown|txt|json)$/.test(lower);
    const isSvg = /\.svg$/.test(lower);
    const isImage = isSvg || /\.(png|jpe?g|webp)$/.test(lower);
    if (!isText && !isImage) {
      out.skipped.push({ path, reason: 'not a text or image file' });
      continue;
    }
    const cap = isText ? limits.maxTextBytes : limits.maxImageBytes;
    if (e.size > cap) {
      out.skipped.push({ path, reason: `larger than ${Math.round(cap / 1024)} KB` });
      continue;
    }
    if (total + e.size > limits.maxTotalBytes)
      throw new SkillZipError('The zip unpacks to more than the allowed size.');
    if (e.method !== 0 && e.method !== 8) {
      out.skipped.push({ path, reason: 'unsupported compression' });
      continue;
    }
    if (e.local + 30 > buf.length || buf.readUInt32LE(e.local) !== LOC)
      throw new SkillZipError('The zip file is damaged (file header).');
    const start = e.local + 30 + buf.readUInt16LE(e.local + 26) + buf.readUInt16LE(e.local + 28);
    if (start + e.comp > buf.length) throw new SkillZipError('The zip file is damaged (data).');
    const raw = buf.subarray(start, start + e.comp);
    let data: Buffer;
    try {
      data =
        e.method === 0
          ? Buffer.from(raw)
          : inflateRawSync(raw, { maxOutputLength: Math.max(1, cap) + 1 });
    } catch {
      throw new SkillZipError(`A file in the zip could not be unpacked: ${path}`);
    }
    if (data.length !== e.size)
      throw new SkillZipError(`A file in the zip is not the size its header says: ${path}`);
    if (crc32 && (crc32(data) >>> 0) !== (e.crc >>> 0))
      throw new SkillZipError(`A file in the zip is damaged: ${path}`);
    total += data.length;
    if (isText) {
      out.texts.push({ path, text: cleanText(data) });
    } else {
      const head = data.subarray(0, 512).toString('utf8').trimStart();
      const mime = isSvg
        ? /^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(head)
          ? ('image/svg+xml' as const)
          : null
        : imageMimeOf(data);
      if (!mime) {
        out.skipped.push({ path, reason: 'not a real PNG, JPEG, WebP or SVG image' });
        continue;
      }
      out.images.push({ path, mime, data });
    }
  }
  return out;
}
