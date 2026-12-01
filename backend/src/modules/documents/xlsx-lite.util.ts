import { inflateRawSync } from 'zlib';

/**
 * Minimal .xlsx reader (zip + sheet XML) for one-off imports such as the GST portal's HSN
 * directory. Reads every sheet's cell text; no formulas, styles or dates.
 */

function readZipEntries(buf: Buffer): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  // End of central directory: signature 0x06054b50, within the last 64 KB.
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('Not a zip / xlsx file');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    const lNameLen = buf.readUInt16LE(localOffset + 26);
    const lExtraLen = buf.readUInt16LE(localOffset + 28);
    const start = localOffset + 30 + lNameLen + lExtraLen;
    const data = buf.subarray(start, start + compSize);
    if (method === 0) out.set(name, Buffer.from(data));
    else if (method === 8) out.set(name, inflateRawSync(data));
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

const decode = (s: string) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, d) => String.fromCharCode(Number(d)))
    .replace(/&amp;/g, '&');

const colIndex = (ref: string) => {
  const letters = ref.replace(/[^A-Z]/g, '');
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
};

/** Every sheet as rows of cell strings, in workbook order. */
export function readXlsxRows(buf: Buffer): string[][][] {
  const files = readZipEntries(buf);
  const shared: string[] = [];
  const ss = files.get('xl/sharedStrings.xml')?.toString('utf8');
  if (ss) {
    for (const m of ss.matchAll(/<si>([\s\S]*?)<\/si>/g)) {
      shared.push(decode([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join('')));
    }
  }
  const sheetNames = [...files.keys()]
    .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/.test(k))
    .sort((a, b) => Number(a.match(/\d+/g)!.pop()) - Number(b.match(/\d+/g)!.pop()));
  return sheetNames.map((name) => {
    const xml = files.get(name)!.toString('utf8');
    const rows: string[][] = [];
    for (const r of xml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
      const row: string[] = [];
      for (const c of r[1].matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const [, ref, attrs, body] = c;
        if (!body) continue;
        let val = '';
        if (/t="s"/.test(attrs)) {
          const v = body.match(/<v>([\s\S]*?)<\/v>/);
          val = v ? shared[Number(v[1])] ?? '' : '';
        } else if (/t="inlineStr"/.test(attrs)) {
          val = decode([...body.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join(''));
        } else {
          const v = body.match(/<v>([\s\S]*?)<\/v>/);
          val = v ? decode(v[1]) : '';
        }
        row[colIndex(ref)] = val;
      }
      rows.push(Array.from(row, (v) => v ?? ''));
    }
    return rows;
  });
}

/** Simple CSV (quotes, commas, newlines in quotes). */
export function readCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

/**
 * Pull HSN/SAC code + description pairs out of any sheet: a cell of 2–8 digits followed by a
 * text cell. Works on the GST portal's "HSN directory" Excel whatever its column order.
 */
export function extractHsnRows(sheets: string[][][]): { code: string; description: string; kind: 'hsn' | 'sac' }[] {
  const out = new Map<string, { code: string; description: string; kind: 'hsn' | 'sac' }>();
  for (const sheet of sheets) {
    const sheetIsSac = sheet.slice(0, 3).some((r) => r.some((c) => /\bSAC\b/i.test(c)));
    for (const r of sheet) {
      const cells = r.map((c) => String(c ?? '').trim());
      const ci = cells.findIndex((c) => /^\d{2,8}$/.test(c.replace(/\s/g, '')));
      if (ci < 0) continue;
      const code = cells[ci].replace(/\s/g, '');
      const description = cells.slice(ci + 1).find((c) => c && !/^\d+(\.\d+)?$/.test(c));
      if (!description) continue;
      const kind = sheetIsSac || code.startsWith('99') ? 'sac' : 'hsn';
      out.set(code, { code, description: description.slice(0, 2000), kind });
    }
  }
  return [...out.values()];
}
