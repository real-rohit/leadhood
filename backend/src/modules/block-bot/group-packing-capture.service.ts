/**
 * Group action make_packing_list: a member posts a packing list in a WhatsApp group — a photo / PDF
 * of the sheet, typed rows or a voice note — and the AI reads its rows (and header: lot / batch
 * no., party, date …) into a packing list. No form in between; the group's packing list format
 * decides the units and extra columns the AI reads.
 *
 * Customer: a phone number on the sheet or in the caption links the list to that lead; without one
 * it is linked later on the Packing lists page (by phone, or a new lead).
 * PI link (group setting packPiLink): none (default) = never; optional = linked when the message
 * names a PI number; required = the bot asks for it. The PI number can be in the photo, its
 * caption, a text just before it, or a reply to the bot's question.
 *
 * Units: the list measures in the unit the sheet is written in (the AI says which; unsure = the
 * format's), never converted.
 *
 * packSendPdf: the list gets its number and PDF right away and the PDF is posted in the same group
 * (one list per message). Off: a draft to check in the CRM; more photos of the same list from the
 * same sender within LAST_TTL are added to it.
 */
import { isGroupSilent } from './group-silence.js';
import { Injectable, Logger, Inject, forwardRef } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { EvolutionApiClient } from '../evolution/providers/evolution-api.client.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { ProformaService } from '../documents/proforma.service.js';
import type { PackingConfig, PackingRow } from '../documents/document.types.js';
import { computePackingTotals, lengthUnitOf, unitsForLength } from '../documents/proforma-calc.util.js';
import { resolveGroupActionConfig } from '../evolution/utils/group-action.util.js';
import { profileHasPhoneTail } from '../../shared/utils/member-phones.util.js';
import type { GroupBotJobPayload } from './block-bot.types.js';
import { normalizeGroupJid } from './block-bot.types.js';
import { bt } from './group-bot-lang.js';

const PI_TTL = 15 * 60;
const WAIT_TTL = 30 * 60;
const LAST_TTL = 30 * 60;
const LOCK_TTL = 60;
const MAX_ROWS = 500;

type ReadRow = Omit<PackingRow, 'id'>;
/** statedTotal = the net area total written on the sheet, to check the rows against. */
/** unit = length unit the sheet is written in ('' = the format's). */
/** offRows = serial numbers of lines whose own written area still differs from their size. */
type Read = { rows: ReadRow[]; header: Record<string, string>; party: string; phone: string; unit: string; statedTotal?: number; offRows?: string[] };
/** What a line itself says, to check the size read: its serial number and the area written on it. */
type RowCheck = { sn: string; area: number };
type OffRow = { sn: string; read: string; net: number; written: number };
type Waiting = Read & { at: number };
type Last = { id: string; piNumber: string; at: number };
type PiLink = 'none' | 'optional' | 'required';

const SYSTEM = `You read packing lists (any goods measured length × width) from photos, PDFs, typed text or voice-note transcripts and return their rows. Copy numbers exactly as written; never invent rows or values. One row per numbered line of the list — never merge several lines into one row, even when they are the same size (each line can have its own deductions). Use pieces only when one line itself says it has several identical pieces, else 1.
Handwritten sheets: go line by line down the printed serial-number column and read each cell of that line on its own. A ditto mark in a cell (", 〃, ", do, -do-, or a short squiggle that is not a full value) means the same value as that column's cell in the row above. Each column dittoes on its own: a deduction applies only to the lines where it is written or dittoed in its own column; an empty deduction cell means no deduction on that line, even if the line above had one. A bracket with a circled count and a sub-total beside a group of lines says how many lines that group has (e.g. a circled 17 = 17 lines of that size) — use it to check which lines have which measurement; it is not a row itself. If the sheet states a total piece count, your rows' pieces must add up to it.`;

/** PI-like token in a short text: "PI 0012", "SRS/PI/26-27/0012", "12". */
export function piFromText(text: string): string | null {
  const t = (text || '').trim();
  if (!t || t.length > 60) return null;
  const full = /[A-Za-z]{1,6}\/[A-Za-z]{1,6}\/[0-9-]{2,7}\/\d{1,6}(?:-R\d+)?/.exec(t);
  if (full) return full[0];
  const m = /(?:^|\b(?:pi|p\.i\.|proforma|invoice)\s*(?:no\.?|number|#)?\s*[:\-]?\s*)(\d{1,6})\s*$/i.exec(t);
  return m ? m[1] : null;
}

/** Net area of rows read, in the format's area unit. */
function netOf(rows: ReadRow[], units: PackingConfig): number {
  return computePackingTotals(rows.map((r, i) => ({ ...r, id: String(i) })), units).net;
}

/** The sheet's own net total differs from the rows read (more than 0.02%, rounding aside): worth a look. */
export function totalMismatch(stated: number | undefined, net: number, created: boolean): boolean {
  if (!stated || !created || !(net > 0)) return false;
  return Math.abs(stated - net) > Math.max(0.1, stated * 0.0002);
}

/** Header fields read by the AI: short label → value, empty ones dropped. */
export function cleanHeader(raw: unknown): Record<string, string> {
  let o: unknown = raw;
  if (typeof raw === 'string') {
    try {
      o = JSON.parse(raw);
    } catch {
      o = {};
    }
  }
  const out: Record<string, string> = {};
  if (!o || typeof o !== 'object' || Array.isArray(o)) return out;
  for (const [k, v] of Object.entries(o as Record<string, unknown>).slice(0, 12)) {
    const key = String(k).trim().slice(0, 40);
    const val = v === null || v === undefined ? '' : String(v).trim().slice(0, 120);
    if (key && val) out[key] = val;
  }
  return out;
}

/** The AI's "inch" / "cm" / "mm" / "ft" / "m" (any spelling), else ''. */
export const cleanUnit = (raw: unknown): string => lengthUnitOf(raw);

/** A customer mobile number in a caption / short text: 10 digits, optionally with +91 / 0 / spaces. */
export function phoneFromText(text: string): string | null {
  const m = /(?:\+?\d{1,3}[\s-]?)?\b(\d{5}[\s-]?\d{5})\b/.exec(text || '');
  return m ? m[0].replace(/[^\d+]/g, '') : null;
}

/** "203x152", "203 × 152 - 5 pcs" on two or more lines = typed rows. */
export function looksLikeRows(text: string): boolean {
  return (text || '').split(/\n/).filter((l) => /\d+(?:\.\d+)?\s*[x×*]\s*\d+(?:\.\d+)?/i.test(l)).length >= 1;
}

const posNum = (v: unknown) => {
  const x = typeof v === 'number' ? v : Number(String(v ?? '').replace(/[^\d.]/g, ''));
  return Number.isFinite(x) && x > 0 ? Math.round(x * 1000) / 1000 : 0;
};

/** The AI's rows that have a length and width (the same ones cleanRows keeps, in order). */
function listOf(raw: unknown): Record<string, unknown>[] {
  let list: unknown = raw;
  if (typeof raw === 'string') {
    try {
      list = JSON.parse(raw);
    } catch {
      list = [];
    }
  }
  if (!Array.isArray(list)) return [];
  return list
    .slice(0, MAX_ROWS)
    .filter((r): r is Record<string, unknown> => !!r && typeof r === 'object' && !!posNum((r as any).length) && !!posNum((r as any).width));
}

/** Serial number + written area of each kept row, lined up with cleanRows. */
export function rowChecks(raw: unknown): RowCheck[] {
  return listOf(raw).map((o, i) => ({ sn: String(o.sn ?? '').trim().slice(0, 10) || String(i + 1), area: posNum(o.area) }));
}

/**
 * Lines whose size − deductions doesn't give the area written on that same line: a misread size,
 * a deduction on the wrong line, a missed / extra ditto. Lines with no written area are not checked.
 * Allows the sheet's own rounding or cutting off (up to 0.06).
 */
export function offRows(rows: ReadRow[], checks: RowCheck[], units: PackingConfig): OffRow[] {
  const div = Number(units.divisor) || 1;
  const out: OffRow[] = [];
  rows.forEach((r, i) => {
    const written = checks[i]?.area;
    if (!written) return;
    const pcs = Math.max(1, r.pieces || 1);
    const net = ((r.length * r.width - r.less.reduce((s, c) => s + c.length * c.width, 0)) / div) * pcs;
    // A written area for one piece of a multi-piece line also counts.
    if (Math.abs(net - written) <= 0.06 || (pcs > 1 && Math.abs(net / pcs - written) <= 0.06)) return;
    const less = r.less.map((c) => ` − ${c.length}×${c.width}`).join('');
    out.push({ sn: checks[i].sn, read: `${r.length}×${r.width}${less}${pcs > 1 ? ` ×${pcs}` : ''}`, net: Math.round(net * 100) / 100, written });
  });
  return out;
}

export function cleanRows(raw: unknown): ReadRow[] {
  const n = posNum;
  const out: ReadRow[] = [];
  for (const o of listOf(raw)) {
    const length = n(o.length);
    const width = n(o.width);
    const less = (Array.isArray(o.less) ? o.less : [])
      .map((c: any) => ({ length: n(c?.length), width: n(c?.width) }))
      .filter((c) => c.length && c.width)
      .slice(0, 3);
    const extra: Record<string, string> = {};
    if (o.extra && typeof o.extra === 'object') {
      for (const [k, v] of Object.entries(o.extra as Record<string, unknown>)) {
        if (v !== null && v !== undefined && String(v).trim()) extra[k.slice(0, 40)] = String(v).trim().slice(0, 120);
      }
    }
    out.push({
      lot: String(o.lot ?? '').trim().slice(0, 60),
      length,
      width,
      pieces: Math.max(1, Math.round(n(o.pieces) || 1)),
      less,
      ...(Object.keys(extra).length ? { extra } : {}),
    });
  }
  return out;
}

@Injectable()
export class GroupPackingCaptureService {
  private readonly logger = new Logger(GroupPackingCaptureService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly redis: RedisService,
    private readonly evolution: EvolutionApiClient,
    @Inject(forwardRef(() => AiCoreService))
    private readonly aiCore: AiCoreService,
    @Inject(forwardRef(() => ProformaService))
    private readonly proformas: ProformaService,
  ) {}

  async handle(job: GroupBotJobPayload, input: { senderKey: string; text: string; voice: boolean }) {
    const scope = `${job.organizationId}:${normalizeGroupJid(job.groupJid)}:${input.senderKey}`;
    return this.withLock(`group-pack:lock:${scope}`, () => this.process(job, input, scope));
  }

  private async process(job: GroupBotJobPayload, input: { senderKey: string; text: string; voice: boolean }, scope: string) {
    const org = job.organizationId;
    const link: PiLink = job.packPiLink || 'none';
    const media = job.type === 'image' || (job.type === 'document' && /pdf|image/i.test(job.mimeType || ''));
    const text = input.text;
    const waiting = link === 'required' ? await this.json<Waiting>(`group-pack:wait:${scope}`) : null;

    // Rows already read, waiting for their PI number: this message is the answer.
    if (!media && waiting?.rows?.length && !looksLikeRows(text)) {
      const pi = piFromText(text);
      if (!pi) return;
      return this.save(job, scope, input.senderKey, pi, waiting);
    }
    // A short text with a PI number before the photo: remember it.
    if (!media && !looksLikeRows(text)) {
      const pi = link !== 'none' ? piFromText(text) : null;
      if (pi) await this.redis.set(`group-pack:pi:${scope}`, pi, PI_TTL);
      return;
    }

    const format = await this.proformas.packingFormatFor(org, job.templateId);
    if (!format) {
      return this.reply(job, bt('gb.pack.noFormat'));
    }
    // Reading + PDF take about a minute: say so at once, on that message.
    await this.reply(
      job,
      job.packSendPdf === false ? bt('gb.pack.reading') : bt('gb.pack.readingPdf'),
    );
    let raw: { piNumber?: string; rowsJson?: string; headerJson?: string; party?: string; customerPhone?: string; sheetUnit?: string; statedTotal?: string };
    try {
      raw = await this.read(job, text, input.voice, media, format, link);
    } catch (err: any) {
      this.logger.warn(`packing read failed: ${err?.message || err}`);
      return this.reply(job, bt('gb.pack.readFailed'));
    }
    const stated = Number(String(raw.statedTotal ?? '').replace(/[^\d.]/g, ''));
    const read: Read = {
      rows: cleanRows(raw.rowsJson),
      header: cleanHeader(raw.headerJson),
      party: String(raw.party || '').trim().slice(0, 120),
      phone: (String(raw.customerPhone || '').replace(/[^\d+]/g, '').length >= 10 ? String(raw.customerPhone).replace(/[^\d+]/g, '') : '') || phoneFromText(text) || '',
      unit: cleanUnit(raw.sheetUnit),
      ...(Number.isFinite(stated) && stated > 0 ? { statedTotal: stated } : {}),
    };
    // The list measures in the sheet's own unit, so its total is checked in that unit too.
    const sheetUnits: PackingConfig = { ...format.units, ...(read.unit ? unitsForLength(read.unit, format.units) : {}) };
    // Each line's own written area checks its size; the sheet's total checks the whole list. Either
    // off: one more careful look at exactly those lines, keep the better reading.
    let off = offRows(read.rows, rowChecks(raw.rowsJson), sheetUnits);
    if (read.rows.length) {
      const net = netOf(read.rows, sheetUnits);
      if (off.length || totalMismatch(read.statedTotal, net, true)) {
        try {
          const again = await this.read(job, text, input.voice, media, format, link, {
            rowsJson: JSON.stringify(read.rows),
            net,
            stated: read.statedTotal,
            areaUnit: sheetUnits.areaUnit,
            off,
          });
          const rows = cleanRows(again.rowsJson);
          const off2 = offRows(rows, rowChecks(again.rowsJson), sheetUnits);
          const gap = (r: ReadRow[]) => (read.statedTotal ? Math.abs(netOf(r, sheetUnits) - read.statedTotal) : 0);
          if (rows.length && (off2.length < off.length || (off2.length === off.length && gap(rows) < gap(read.rows)))) {
            read.rows = rows;
            off = off2;
          }
        } catch (err: any) {
          this.logger.warn(`packing re-check failed: ${err?.message || err}`);
        }
      }
    }
    if (off.length) read.offRows = off.map((o) => o.sn);
    if (!read.rows.length) {
      return media ? this.reply(job, bt('gb.pack.noRows')) : undefined;
    }
    let pi: string | null = null;
    if (link !== 'none') {
      const last = job.packSendPdf === false ? await this.json<Last>(`group-pack:last:${scope}`) : null;
      pi =
        piFromText(String(raw.piNumber || '')) ||
        (String(raw.piNumber || '').trim() || null) ||
        piFromText(text) ||
        (await this.redis.get(`group-pack:pi:${scope}`)) ||
        last?.piNumber ||
        null;
    }
    if (!pi && link === 'required') {
      await this.redis.set(`group-pack:wait:${scope}`, JSON.stringify({ ...read, at: Date.now() } satisfies Waiting), WAIT_TTL);
      return this.reply(job, bt('gb.pack.askPi', { n: read.rows.length }));
    }
    return this.save(job, scope, input.senderKey, pi, read);
  }

  private async save(job: GroupBotJobPayload, scope: string, senderKey: string, pi: string | null, read: Read) {
    const org = job.organizationId;
    const link: PiLink = job.packPiLink || 'none';
    const sendPdf = job.packSendPdf !== false;
    const format = await this.proformas.packingFormatFor(org, job.templateId);
    if (!format) return this.reply(job, bt('gb.pack.noFormat'));
    const last = sendPdf ? null : await this.json<Last>(`group-pack:last:${scope}`);
    const sender = await this.userByPhone(org, senderKey);
    const sameList = (p: string | null) =>
      !!last && (p ? !!last.piNumber && (last.piNumber === p || last.piNumber.endsWith(p) || p.endsWith(last.piNumber)) : !last.piNumber);
    const make = (p: string | null) =>
      this.proformas.packingFromGroup(org, {
        templateId: format.id,
        piNumber: p,
        rows: read.rows,
        header: read.header,
        buyerName: read.party,
        customerPhone: read.phone || null,
        sheetUnit: read.unit || null,
        senderUserId: sender?.id ?? null,
        appendToId: sameList(p) ? last!.id : null,
        makePdf: sendPdf,
      });
    let res: Awaited<ReturnType<ProformaService['packingFromGroup']>>;
    let note = '';
    try {
      res = await make(pi);
      if ('error' in res && link === 'optional') {
        note = ` (no PI "${pi}" found, so it is not linked to a PI)`;
        res = await make(null);
      }
    } catch (err: any) {
      this.logger.warn(`packing list from group failed: ${err?.message || err}`);
      if (link === 'required') await this.redis.set(`group-pack:wait:${scope}`, JSON.stringify({ ...read, at: Date.now() } satisfies Waiting), WAIT_TTL);
      return this.reply(job, bt('gb.pack.makeFailed', { error: String(err?.message || 'error').slice(0, 120) }));
    }
    if ('error' in res) {
      await this.redis.set(`group-pack:wait:${scope}`, JSON.stringify({ ...read, at: Date.now() } satisfies Waiting), WAIT_TTL);
      return this.reply(job, bt('gb.pack.noPi', { pi }));
    }
    await this.redis.del(`group-pack:wait:${scope}`);
    await this.redis.del(`group-pack:pi:${scope}`);
    if (!sendPdf) {
      await this.redis.set(`group-pack:last:${scope}`, JSON.stringify({ id: res.id, piNumber: res.piNumber || '', at: Date.now() } satisfies Last), LAST_TTL);
    }
    await this.logRun(job, senderKey, sender?.name || null, res);
    const off = (!read.unit || read.unit === res.lengthUnit) && totalMismatch(read.statedTotal, res.net, res.created);
    const rowsOff = res.created && read.offRows?.length ? read.offRows : [];
    const warnings = [
      off ? bt('gb.pack.totalOff', { total: read.statedTotal, unit: res.areaUnit }) : '',
      rowsOff.length
        ? bt('gb.pack.rowsOff', { rows: rowsOff.slice(0, 12).join(', '), more: rowsOff.length > 12 ? bt('gb.pack.andMore', { n: rowsOff.length - 12 }) : '' })
        : '',
    ].filter(Boolean);
    const total = `${res.pieces} pcs, ${res.net} ${res.areaUnit}${warnings.length ? ` ⚠️ ${warnings.join('. ')}` : ''}`;
    const forPi = res.piNumber
      ? bt('gb.pack.forPi', { pi: res.piNumber })
      : res.customerName
        ? bt('gb.pack.forCustomer', { name: res.customerName })
        : res.customerPhone
          ? bt('gb.pack.noLead', { phone: res.customerPhone })
          : '';
    // Optional CSV (Excel) of the same list, right after the PDF / text.
    const postCsv = async () => {
      if (!job.packSendCsv || (await isGroupSilent(this.db, job.providerInstanceId, job.groupJid))) return;
      try {
        const { csv, fileName } = await this.proformas.packingCsv(job.organizationId, res.id);
        await this.evolution.sendMedia(job.providerInstanceId, job.groupJid, Buffer.from(csv, 'utf8').toString('base64'), 'document', '', fileName, 'text/csv');
      } catch (err: any) {
        this.logger.warn(`packing CSV send failed: ${err?.message || err}`);
      }
    };
    if (res.pdfKey) {
      const caption = bt('gb.pack.done', { number: res.number, forPi, rows: res.rows, total, note });
      const sent = await this.sendPdf(job, res.pdfKey, res.pdfFileName || 'Packing-list.pdf', caption);
      if (!sent) await this.reply(job, bt('gb.pack.pdfNotSent', { caption }));
      return postCsv();
    }
    if (sendPdf) {
      await this.reply(
        job,
        bt('gb.pack.pdfFailed', { forPi, rows: res.rows, total, note, error: String(res.pdfError || 'error').slice(0, 160) }),
      );
      return postCsv();
    }
    await this.reply(
      job,
      res.created
        ? bt('gb.pack.draft', { forPi, rows: res.added, total, note })
        : bt('gb.pack.added', { added: res.added, forPi, rows: res.rows, total }),
    );
    return postCsv();
  }

  private async read(
    job: GroupBotJobPayload,
    text: string,
    voice: boolean,
    media: boolean,
    format: NonNullable<Awaited<ReturnType<ProformaService['packingFormatFor']>>>,
    link: PiLink,
    recheck?: { rowsJson: string; net: number; stated?: number; areaUnit: string; off: OffRow[] },
  ): Promise<{ piNumber?: string; rowsJson?: string; headerJson?: string; party?: string; customerPhone?: string; sheetUnit?: string; statedTotal?: string }> {
    const hints = await this.groupInstructions(job);
    const cols = format.columns.map((c) => `${c.key} (${c.label})`).join(', ');
    const prompt = [
      `Packing list format "${format.name}" (usually ${format.units.lengthUnit}, area ${format.units.areaUnit}). The sheet may be written in another unit: copy the numbers exactly as written and say which unit in sheetUnit — never convert them.`,
      cols ? `Extra columns to fill per row (extra object keys): ${cols}.` : 'No extra columns.',
      `Up to ${format.units.lessCuts} deductions (less cuts) per row, each length × width in the sheet's unit.`,
      'Lot / bundle / batch number goes in lot (a heading above several rows, or one such number at the top of the sheet, applies to each row).',
      hints ? `Notes for this group from the owner: ${hints}` : '',
      text ? `Message (${voice ? 'voice-note transcript' : media ? 'caption' : 'text'}): ${JSON.stringify(text.slice(0, 6000))}` : '',
      recheck
        ? [
            `A first reading gave these rows: ${recheck.rowsJson.slice(0, 20000)}`,
            recheck.stated && totalMismatch(recheck.stated, recheck.net, true)
              ? `Their net total is ${recheck.net} ${recheck.areaUnit}, but the sheet says ${recheck.stated}.`
              : '',
            recheck.off.length
              ? `These lines don't match the area written on them: ${recheck.off
                  .slice(0, 40)
                  .map((o) => `line ${o.sn}: read ${o.read} = ${o.net}, the line says ${o.written}`)
                  .join('; ')}. Look at each of those lines again: a digit of the size, a deduction that belongs to another line, or a ditto / dot taken for a deduction.`
              : '',
            'Some lines were misread. Read the sheet again line by line and return the full corrected list.',
          ]
            .filter(Boolean)
            .join('\n')
        : '',
    ]
      .filter(Boolean)
      .join('\n');
    const fields: Record<string, string> = {
      ...(link !== 'none' ? { piNumber: 'The proforma invoice (PI) number this packing list is for, exactly as written, or "" if not shown.' } : {}),
      party: 'Buyer / party / consignee name, only when written after a label like "Shri", "M/s", "Party", "Buyer" or "To"; else "". A product / variety name is not a party.',
      customerPhone: 'The customer / party mobile number written on the sheet or in the message, digits only, or "". Not a vehicle, lot or bill number.',
      sheetUnit: `Length unit the measurements on this sheet are written in: "inch", "cm" or "mm" — from a unit written on the sheet or in the message, or from the owner's notes for this group (e.g. usual sizes of their goods). "" if unsure — then it is ${format.units.lengthUnit}.`,
      statedTotal: 'The final net total area written on the sheet (after deductions), as a number, or "" if none.',
      headerJson:
        'JSON object of other details written at the top of the sheet, short label → value as written, e.g. {"Lot No.": "…", "Item": "…", "Date": "…", "Vehicle No.": "…", "Total Pcs": "…"}. Leave out blank ones. {} if none.',
      rowsJson:
        'JSON array of rows: [{"sn": string, "lot": string, "length": number, "width": number, "pieces": number, "less": [{"length": number, "width": number}], "area": number | null, "extra": {columnKey: string}}]. sn = the serial number printed or written on that line. area = the area (sq.ft / sq.m) written on that same line, copied exactly — never calculate it; null when the line has none. [] if none.',
    };
    if (media) {
      const data = await this.evolution.getBase64FromMediaMessage(job.providerInstanceId, job.rawMessage, false);
      if (!data?.base64) throw new Error('media download failed');
      const b64 = data.base64.includes(',') ? data.base64.split(',').pop()! : data.base64;
      const mimeType = (data.mimetype || job.mimeType || 'image/jpeg').split(';')[0].trim().toLowerCase();
      return this.aiCore.generateStructuredFromMedia(job.organizationId, 'group_packing_list', `${prompt}\nRead the attached packing list.`, [{ mimeType, base64: b64 }], fields, SYSTEM, { model: job.packModel });
    }
    return this.aiCore.generateStructured<{ piNumber?: string; rowsJson?: string; headerJson?: string; party?: string; customerPhone?: string; sheetUnit?: string; statedTotal?: string }>(
      job.organizationId,
      'group_packing_list',
      prompt,
      {
        type: 'object',
        properties: Object.fromEntries(Object.entries(fields).map(([k, d]) => [k, { type: 'string', description: d }])),
        required: Object.keys(fields),
      },
      SYSTEM,
    );
  }

  private async groupInstructions(job: GroupBotJobPayload): Promise<string> {
    const rows = (await this.db.db.execute(sql`
      SELECT action_config FROM whatsapp_groups
      WHERE organization_id = ${job.organizationId} AND whatsapp_instance_id = ${job.instanceDbId}
        AND group_jid = ${job.groupJid} LIMIT 1`)) as unknown as Array<{ action_config: unknown }>;
    return resolveGroupActionConfig(rows[0]?.action_config).instructions;
  }

  private async userByPhone(org: string, phone: string): Promise<{ id: string; name: string } | null> {
    if (!phone || !/^\d{10}$/.test(phone)) return null;
    const rows = (await this.db.db.execute(sql`
      SELECT u.id, u.name FROM organization_memberships m JOIN users u ON u.id = m.user_id
      WHERE m.organization_id = ${org} AND u.deleted_at IS NULL AND u.status = 'active'
        AND ${profileHasPhoneTail(sql`u.profile`, phone)}
      LIMIT 1`)) as unknown as Array<{ id: string; name: string }>;
    return rows[0] ?? null;
  }

  private async logRun(job: GroupBotJobPayload, senderKey: string, senderName: string | null, res: Record<string, unknown>) {
    await this.db.db
      .execute(
        sql`
        INSERT INTO group_action_runs (id, organization_id, group_id, sender_phone, sender_name, action_type, form_id, status, fields, result, error, message_ids)
        VALUES (${randomUUID()}, ${job.organizationId},
          (SELECT id FROM whatsapp_groups WHERE organization_id = ${job.organizationId} AND whatsapp_instance_id = ${job.instanceDbId} AND group_jid = ${job.groupJid} LIMIT 1),
          ${senderKey}, ${senderName}, 'make_packing_list', NULL, 'saved', '{}'::jsonb, ${JSON.stringify(res)}::jsonb, NULL, ${JSON.stringify([job.messageId])}::jsonb)`,
      )
      .catch((err) => this.logger.warn(`packing run log failed: ${err?.message || err}`));
  }

  private async json<T>(key: string): Promise<T | null> {
    try {
      const raw = await this.redis.get(key);
      return raw ? (JSON.parse(raw) as T) : null;
    } catch {
      return null;
    }
  }

  /** Posts the PDF in the group as a document (the file itself, not a link); false when it failed. */
  private async sendPdf(job: GroupBotJobPayload, pdfKey: string, fileName: string, caption: string): Promise<boolean> {
    // Shadow mode: nothing is posted; the list stays in the app.
    if (await isGroupSilent(this.db, job.providerInstanceId, job.groupJid)) return true;
    try {
      const { media, mimeType } = await this.proformas.pdfMedia(pdfKey);
      await this.evolution.sendMedia(job.providerInstanceId, job.groupJid, media, 'document', caption, fileName, mimeType);
      return true;
    } catch (err: any) {
      this.logger.warn(`packing PDF send failed: ${err?.message || err}`);
      return false;
    }
  }

  private async reply(job: GroupBotJobPayload, text: string) {
    if (await isGroupSilent(this.db, job.providerInstanceId, job.groupJid)) return;
    const quoted = job.messageId ? { id: job.messageId, participant: job.participantJid || undefined } : undefined;
    try {
      await this.evolution.sendText(job.providerInstanceId, job.groupJid, text, quoted).catch(() =>
        this.evolution.sendText(job.providerInstanceId, job.groupJid, text),
      );
    } catch (err: any) {
      this.logger.error(`packing group reply failed: ${err?.message || err}`);
    }
  }

  private async withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const token = randomUUID();
    for (let i = 0; i < 60 && !(await this.redis.setIfNotExists(key, token, LOCK_TTL)); i++) {
      await new Promise((r) => setTimeout(r, 500));
    }
    try {
      return await fn();
    } finally {
      if ((await this.redis.get(key)) === token) await this.redis.del(key);
    }
  }
}
