import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { VENDOR_MIN_IMAGE_PX, VENDOR_PDF_MAX_PAGES } from './vendor-suite.types.js';

/**
 * Vendor catalogue PDFs (docs/vendors/contracts.md §4.3): embedded photos per page and page text.
 *
 * pdfjs-dist (Apache-2.0, not mupdf which is AGPL) is ESM-only. The backend builds to CommonJS, so a
 * plain `import()` would be turned into `require()` and fail: the import is kept out of the CJS build
 * with the same trick as videos/hyperframes-renderer.service.ts, and cached after the first load.
 */
// eslint-disable-next-line @typescript-eslint/no-implied-eval
const dynamicImport = new Function('m', 'return import(m)') as (m: string) => Promise<any>;
let pdfjsPromise: Promise<any> | null = null;
const loadPdfjs = (): Promise<any> => (pdfjsPromise ??= dynamicImport('pdfjs-dist/legacy/build/pdf.mjs'));

/** pdfjs ImageKind values. */
const IMAGE_KIND_GRAYSCALE_1BPP = 1;
const IMAGE_KIND_RGB_24BPP = 2;
const IMAGE_KIND_RGBA_32BPP = 3;

/** Wait at most this long for one image object of a page to be decoded. */
const IMAGE_OBJECT_TIMEOUT_MS = 15_000;
/** A page with more images than this is a pattern / tile sheet; keep the first ones only. */
const MAX_IMAGES_PER_PAGE = 12;
/** Raw pixel buffers above this are skipped (a 6000 × 6000 RGBA scan is 144 MB). */
const MAX_RAW_PIXELS = 30_000_000;
/** Stored photos are made at most this wide / high. */
const MAX_OUTPUT_PX = 2000;

export interface PdfPageImage {
  /** 1-based page number. */
  page: number;
  /** JPEG bytes. */
  jpeg: Buffer;
  width: number;
  height: number;
  /** sha256 hex of the JPEG bytes. */
  hash: string;
}

export interface PdfPageText {
  page: number;
  text: string;
}

export interface PdfReadResult {
  /** Pages in the file. */
  totalPages: number;
  /** Pages read (≤ maxPages). */
  pagesRead: number;
  images: PdfPageImage[];
  texts: PdfPageText[];
}

export interface RawImageData {
  width: number;
  height: number;
  kind?: number;
  data?: Uint8Array | Uint8ClampedArray | null;
}

/** Pixel channels of a pdfjs image object, or null when it is not raw pixel data we can encode. */
export function rawChannels(img: RawImageData): 1 | 3 | 4 | null {
  if (!img?.data || !img.width || !img.height) return null;
  const px = img.width * img.height;
  if (img.kind === IMAGE_KIND_RGBA_32BPP && img.data.length >= px * 4) return 4;
  if (img.kind === IMAGE_KIND_RGB_24BPP && img.data.length >= px * 3) return 3;
  if (img.kind === IMAGE_KIND_GRAYSCALE_1BPP && img.data.length >= Math.ceil(img.width / 8) * img.height) return 1;
  // Some builds leave kind out: infer from the length.
  if (img.data.length === px * 4) return 4;
  if (img.data.length === px * 3) return 3;
  return null;
}

/** 1 bit per pixel (rows padded to a byte) → 1 byte per pixel (0 / 255). */
export function unpackGrayscale1bpp(data: Uint8Array | Uint8ClampedArray, width: number, height: number): Buffer {
  const stride = Math.ceil(width / 8);
  const out = Buffer.alloc(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const byte = data[y * stride + (x >> 3)];
      out[y * width + x] = byte & (0x80 >> (x & 7)) ? 255 : 0;
    }
  }
  return out;
}

/** Longest side may be at most this many times the shortest: thinner images are banners / strips. */
const MAX_PRODUCT_ASPECT = 6;

/** Big enough to be a product photo (both sides ≥ VENDOR_MIN_IMAGE_PX) and not a thin banner or strip. */
export function isProductSized(width: number | null | undefined, height: number | null | undefined, min = VENDOR_MIN_IMAGE_PX): boolean {
  if (!width || !height || width < min || height < min) return false;
  return Math.max(width, height) / Math.min(width, height) <= MAX_PRODUCT_ASPECT;
}

/** Raw pdfjs pixels → JPEG (sharp). Null when the data cannot be encoded. */
export async function rawImageToJpeg(img: RawImageData): Promise<Buffer | null> {
  const channels = rawChannels(img);
  if (!channels || !img.data) return null;
  if (img.width * img.height > MAX_RAW_PIXELS) return null;
  const pixels =
    channels === 1
      ? unpackGrayscale1bpp(img.data, img.width, img.height)
      : Buffer.from(img.data.buffer, img.data.byteOffset, img.width * img.height * channels);
  return sharp(pixels, { raw: { width: img.width, height: img.height, channels } })
    .resize({ width: MAX_OUTPUT_PX, height: MAX_OUTPUT_PX, fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#ffffff' })
    .jpeg({ quality: 82, mozjpeg: true })
    .toBuffer();
}

/** Join pdfjs text items into lines (an item with hasEOL ends a line). */
export function joinTextItems(items: Array<{ str?: string; hasEOL?: boolean }>): string {
  let out = '';
  for (const item of items) {
    if (typeof item?.str !== 'string') continue;
    out += item.str;
    out += item.hasEOL ? '\n' : item.str && !item.str.endsWith(' ') ? ' ' : '';
  }
  return out
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

function objectOf(page: any, objId: string): Promise<RawImageData | null> {
  const store = objId.startsWith('g_') ? page.commonObjs : page.objs;
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), IMAGE_OBJECT_TIMEOUT_MS);
    try {
      store.get(objId, (data: RawImageData | null) => {
        clearTimeout(timer);
        resolve(data ?? null);
      });
    } catch {
      clearTimeout(timer);
      resolve(null);
    }
  });
}

/**
 * Read a PDF: page text (getTextContent) and embedded photos (operator list paintImageXObject →
 * page.objs → raw pixels → JPEG), first `maxPages` pages. Photos smaller than VENDOR_MIN_IMAGE_PX on
 * either side and repeats (same bytes, e.g. a logo on every page) are dropped.
 */
export async function readPdfCatalogue(
  buffer: Buffer,
  opts: { maxPages?: number; minImagePx?: number; wantImages?: boolean; maxImages?: number } = {},
): Promise<PdfReadResult> {
  const pdfjs = await loadPdfjs();
  const maxPages = Math.max(0, Math.min(opts.maxPages ?? VENDOR_PDF_MAX_PAGES, VENDOR_PDF_MAX_PAGES));
  const minPx = opts.minImagePx ?? VENDOR_MIN_IMAGE_PX;
  // Stop collecting photos once this many are kept (text is still read on every page), so a big
  // scanned catalogue never holds hundreds of decoded JPEGs in memory.
  const maxImages = Math.max(0, opts.maxImages ?? Number.POSITIVE_INFINITY);
  const OPS = pdfjs.OPS as Record<string, number>;
  const loadingTask = pdfjs.getDocument({
    // pdfjs takes ownership of (and may detach) the array it is given: pass a copy.
    data: new Uint8Array(buffer),
    // Raw pixel data instead of ImageBitmap; no fonts / eval needed for text + images.
    isOffscreenCanvasSupported: false,
    isEvalSupported: false,
    disableFontFace: true,
    useSystemFonts: false,
    verbosity: 0,
  });
  const doc = await loadingTask.promise;
  const images: PdfPageImage[] = [];
  const texts: PdfPageText[] = [];
  const seen = new Set<string>();
  const totalPages: number = doc.numPages;
  const pagesRead = Math.min(totalPages, maxPages);
  try {
    for (let n = 1; n <= pagesRead; n++) {
      // pdfjs runs in the API process (fake worker) and decodes images in JS: give the event loop a
      // turn between pages so requests and websockets are not starved by a long catalogue.
      await yieldToEventLoop();
      const page = await doc.getPage(n);
      try {
        const content = await page.getTextContent();
        const text = joinTextItems(content.items as Array<{ str?: string; hasEOL?: boolean }>);
        if (text) texts.push({ page: n, text });

        if (opts.wantImages === false || images.length >= maxImages) continue;
        const ops = await page.getOperatorList();
        let onPage = 0;
        for (
          let i = 0;
          i < ops.fnArray.length && onPage < MAX_IMAGES_PER_PAGE && images.length < maxImages;
          i++
        ) {
          const fn = ops.fnArray[i];
          let img: RawImageData | null = null;
          if (fn === OPS.paintImageXObject || fn === OPS.paintImageXObjectRepeat) {
            const objId = ops.argsArray[i]?.[0];
            if (typeof objId !== 'string') continue;
            img = await objectOf(page, objId);
          } else if (fn === OPS.paintInlineImageXObject) {
            img = (ops.argsArray[i]?.[0] as RawImageData) ?? null;
          } else {
            continue;
          }
          if (!img || !isProductSized(img.width, img.height, minPx)) continue;
          await yieldToEventLoop();
          let jpeg: Buffer | null = null;
          try {
            jpeg = await rawImageToJpeg(img);
          } catch {
            jpeg = null;
          }
          if (!jpeg) continue;
          const hash = createHash('sha256').update(jpeg).digest('hex');
          if (seen.has(hash)) continue;
          seen.add(hash);
          const meta = await sharp(jpeg).metadata().catch(() => null);
          images.push({
            page: n,
            jpeg,
            width: meta?.width ?? img.width,
            height: meta?.height ?? img.height,
            hash,
          });
          onPage++;
        }
      } finally {
        page.cleanup();
      }
    }
  } finally {
    await doc.destroy().catch(() => undefined);
  }
  return { totalPages, pagesRead, images, texts };
}

/** Page count only (cheap: no text, no images). */
export async function pdfPageCount(buffer: Buffer): Promise<number> {
  const pdfjs = await loadPdfjs();
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buffer), isEvalSupported: false, verbosity: 0 }).promise;
  try {
    return doc.numPages as number;
  } finally {
    await doc.destroy().catch(() => undefined);
  }
}

/** Looks like a PDF file (magic bytes). */
export function looksLikePdf(buffer: Buffer | null | undefined): boolean {
  return !!buffer && buffer.length > 4 && buffer.subarray(0, 5).toString('latin1') === '%PDF-';
}

/** One product row Gemini read from a catalogue (contracts §4.3). */
export interface CatalogueProductRow {
  name: string;
  grade?: string | null;
  sizes?: string | null;
  thickness?: string | null;
  rate?: string | null;
  rateUnit?: string | null;
  currency?: string | null;
  /** 1-based PDF page, or null. */
  page?: number | null;
  /** Website page the row came from. */
  url?: string | null;
}

/** Gemini responseSchema for catalogue rows (PDF: page; website: url). */
export function catalogueRowsSchema(withUrl = false): Record<string, any> {
  const row: Record<string, any> = {
    type: 'OBJECT',
    properties: {
      name: { type: 'STRING', description: 'Product name exactly as written (variety / model / item).' },
      grade: { type: 'STRING', description: 'Grade or quality, if written; else empty.' },
      sizes: { type: 'STRING', description: 'Sizes, if written; else empty.' },
      thickness: { type: 'STRING', description: 'Thickness or another key spec, if written; else empty.' },
      rate: { type: 'STRING', description: 'Price as written (number only or with unit), if written; else empty.' },
      rateUnit: { type: 'STRING', description: 'Price unit (per sqft, per sqm, per piece, per ton…), if written; else empty.' },
      currency: { type: 'STRING', description: 'Currency code (INR, USD…) if a price is written; else empty.' },
      page: { type: 'INTEGER', description: 'Page number (1-based) where the product is shown; 0 if unknown.' },
    },
    required: ['name'],
  };
  if (withUrl) {
    delete row.properties.page;
    row.properties.url = { type: 'STRING', description: 'The page address (URL) the product is listed on.' };
  }
  return {
    type: 'OBJECT',
    properties: { rows: { type: 'ARRAY', items: row } },
    required: ['rows'],
  };
}

const str = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  const s = String(v).replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, max) : null;
};

/** Clean the model's rows: names required, duplicates (same name + page) dropped, at most `max`. */
export function cleanCatalogueRows(raw: unknown, opts: { maxPage?: number; max?: number } = {}): CatalogueProductRow[] {
  const list = Array.isArray((raw as any)?.rows) ? ((raw as any).rows as unknown[]) : Array.isArray(raw) ? raw : [];
  const out: CatalogueProductRow[] = [];
  const seen = new Set<string>();
  for (const r of list) {
    if (!r || typeof r !== 'object') continue;
    const o = r as Record<string, unknown>;
    const name = str(o.name, 200);
    if (!name || name.length < 2) continue;
    const pageNum = Number(o.page);
    const page =
      Number.isInteger(pageNum) && pageNum >= 1 && (!opts.maxPage || pageNum <= opts.maxPage) ? pageNum : null;
    const url = str(o.url, 2000);
    const key = `${name.toLowerCase()}|${page ?? ''}|${url ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      name,
      grade: str(o.grade, 64),
      sizes: str(o.sizes, 300),
      thickness: str(o.thickness, 128),
      rate: str(o.rate, 64),
      rateUnit: str(o.rateUnit, 32),
      currency: str(o.currency, 8),
      page,
      url,
    });
    if (out.length >= (opts.max ?? 300)) break;
  }
  return out;
}

/**
 * The product name a photo on `page` gets: the only row on that page; or, when the page lists as
 * many rows as it has photos, the row at the photo's position; else null (the photo model picks).
 */
export function productNameForPagePhoto(
  rows: CatalogueProductRow[],
  page: number,
  photoIndexOnPage: number,
  photosOnPage: number,
): string | null {
  const onPage = rows.filter((r) => r.page === page);
  if (onPage.length === 1) return onPage[0].name;
  if (onPage.length > 1 && onPage.length === photosOnPage) return onPage[photoIndexOnPage]?.name ?? null;
  return null;
}

/** Text for the model when the PDF is not sent inline: "--- Page N ---" blocks, capped. */
export function pagesTextForPrompt(texts: PdfPageText[], maxChars = 60_000): string {
  let out = '';
  for (const t of texts) {
    const block = `--- Page ${t.page} ---\n${t.text.slice(0, 4000)}\n`;
    if (out.length + block.length > maxChars) break;
    out += block;
  }
  return out;
}
