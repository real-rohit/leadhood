import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  COLONY_ROLES,
  colonyBillHeads,
  colonyComplaintHandlers,
  colonyContacts,
  colonyUnits,
  type ColonyRole,
} from '../../core/database/schema/colony.js';
import { customers } from '../../core/database/schema/customers.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { whatsappInstances } from '../../core/database/schema/index.js';
import { normalizePhoneNumber } from '../leads/utils/phone.util.js';
import { readCsvRows, readXlsxRows } from '../documents/xlsx-lite.util.js';
import {
  planColonyImport,
  unitCode,
  type ImportPlan,
} from './colony-import.util.js';

export const DEFAULT_COMPLAINT_CATEGORIES = [
  'plumbing',
  'electrical',
  'lift',
  'housekeeping',
  'security',
  'carpentry',
  'other',
];

/** Colony settings (organizations.settings.colony). Every value has a default. */
export type ColonySettings = {
  billingCycle: 'monthly' | 'quarterly';
  /** Day of the month bills go out. */
  billDay: number;
  /** Days after the bill date a bill is due. */
  dueDays: number;
  lateFee: { enabled: boolean; amount: number };
  /** Expenses above this need approval. */
  expenseApprovalLimit: number;
  expenseApprovers: 'secretary' | 'two_members';
  /** Residents may ask the bot for a vendor's number. */
  shareVendorNumbers: boolean;
  /** When the vendor gets the resident's phone. */
  shareResidentPhone: 'after_accept' | 'before_accept';
  /** A collector holding cash longer than this alerts the secretary. */
  cashHoldDays: number;
  /** Reminder days after the bill date (gentle, firm, final). */
  reminderDays: number[];
  quietHours: { start: string; end: string };
  /** Who sees the defaulter list. */
  defaulterVisibility: 'committee' | 'count_for_residents';
  /** UPI ID of the society's own account (shown in bills). */
  upiId: string;
  complaintCategories: string[];
};

export const DEFAULT_COLONY_SETTINGS: ColonySettings = {
  billingCycle: 'monthly',
  billDay: 1,
  dueDays: 10,
  lateFee: { enabled: false, amount: 0 },
  expenseApprovalLimit: 10000,
  expenseApprovers: 'secretary',
  shareVendorNumbers: false,
  shareResidentPhone: 'after_accept',
  cashHoldDays: 3,
  reminderDays: [5, 15, 25],
  quietHours: { start: '21:00', end: '08:00' },
  defaulterVisibility: 'committee',
  upiId: '',
  complaintCategories: DEFAULT_COMPLAINT_CATEGORIES,
};

export function resolveColonySettings(raw: unknown): ColonySettings {
  const s =
    raw && typeof raw === 'object' ? (raw as Partial<ColonySettings>) : {};
  return {
    ...DEFAULT_COLONY_SETTINGS,
    ...s,
    lateFee: { ...DEFAULT_COLONY_SETTINGS.lateFee, ...(s.lateFee ?? {}) },
    quietHours: {
      ...DEFAULT_COLONY_SETTINGS.quietHours,
      ...(s.quietHours ?? {}),
    },
  };
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Checks a settings patch; throws on a bad value. Only the given keys are returned. */
export function validateColonySettingsPatch(
  patch: Record<string, unknown>,
): Partial<ColonySettings> {
  const out: Partial<ColonySettings> = {};
  const bad = (k: string, why: string) => {
    throw new BadRequestException(`${k}: ${why}`);
  };
  const int = (k: string, min: number, max: number) => {
    const v = patch[k];
    if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max)
      bad(k, `must be a whole number from ${min} to ${max}`);
    return v as number;
  };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    switch (k) {
      case 'billingCycle':
        if (v !== 'monthly' && v !== 'quarterly')
          bad(k, 'monthly or quarterly');
        out.billingCycle = v as ColonySettings['billingCycle'];
        break;
      case 'billDay':
        out.billDay = int(k, 1, 28);
        break;
      case 'dueDays':
        out.dueDays = int(k, 0, 60);
        break;
      case 'cashHoldDays':
        out.cashHoldDays = int(k, 1, 30);
        break;
      case 'expenseApprovalLimit':
        if (typeof v !== 'number' || v < 0) bad(k, 'an amount of 0 or more');
        out.expenseApprovalLimit = v as number;
        break;
      case 'expenseApprovers':
        if (v !== 'secretary' && v !== 'two_members')
          bad(k, 'secretary or two_members');
        out.expenseApprovers = v as ColonySettings['expenseApprovers'];
        break;
      case 'shareVendorNumbers':
        if (typeof v !== 'boolean') bad(k, 'true or false');
        out.shareVendorNumbers = v as boolean;
        break;
      case 'shareResidentPhone':
        if (v !== 'after_accept' && v !== 'before_accept')
          bad(k, 'after_accept or before_accept');
        out.shareResidentPhone = v as ColonySettings['shareResidentPhone'];
        break;
      case 'defaulterVisibility':
        if (v !== 'committee' && v !== 'count_for_residents')
          bad(k, 'committee or count_for_residents');
        out.defaulterVisibility = v as ColonySettings['defaulterVisibility'];
        break;
      case 'upiId':
        if (
          typeof v !== 'string' ||
          (v.trim() && !/^[\w.-]{2,256}@[a-zA-Z]{2,64}$/.test(v.trim()))
        )
          bad(k, 'a UPI ID like society@okhdfcbank');
        out.upiId = (v as string).trim();
        break;
      case 'lateFee': {
        const lf = v as { enabled?: unknown; amount?: unknown };
        if (!lf || typeof lf !== 'object') bad(k, '{ enabled, amount }');
        if (lf.enabled !== undefined && typeof lf.enabled !== 'boolean')
          bad('lateFee.enabled', 'true or false');
        if (
          lf.amount !== undefined &&
          (typeof lf.amount !== 'number' || lf.amount < 0)
        )
          bad('lateFee.amount', 'an amount of 0 or more');
        out.lateFee = lf as ColonySettings['lateFee'];
        break;
      }
      case 'quietHours': {
        const q = v as { start?: unknown; end?: unknown };
        if (!q || typeof q !== 'object') bad(k, '{ start, end }');
        for (const part of ['start', 'end'] as const) {
          if (
            q[part] !== undefined &&
            (typeof q[part] !== 'string' || !TIME.test(q[part]))
          )
            bad(`quietHours.${part}`, 'HH:MM');
        }
        out.quietHours = q as ColonySettings['quietHours'];
        break;
      }
      case 'reminderDays':
        if (
          !Array.isArray(v) ||
          v.length > 6 ||
          v.some(
            (d) =>
              typeof d !== 'number' || !Number.isInteger(d) || d < 1 || d > 90,
          )
        ) {
          bad(k, 'up to 6 day numbers from 1 to 90');
        }
        out.reminderDays = [...new Set(v as number[])].sort((a, b) => a - b);
        break;
      case 'complaintCategories':
        if (
          !Array.isArray(v) ||
          !v.length ||
          v.some((c) => typeof c !== 'string' || !c.trim() || c.length > 60)
        ) {
          bad(k, 'a list of category names');
        }
        out.complaintCategories = [
          ...new Set((v as string[]).map((c) => c.trim().toLowerCase())),
        ];
        break;
      default:
        bad(k, 'unknown setting');
    }
  }
  return out;
}

export type ContactInput = {
  name?: string;
  phone: string;
  unit?: string | null;
  roles?: string[];
  trade?: string | null;
  active?: boolean;
};

export type UnitInput = {
  tower?: string | null;
  flat: string;
  unitType?: string | null;
  areaSqft?: number | null;
  openingDue?: number | null;
  active?: boolean;
};

export type BillHeadInput = {
  name: string;
  rule?: 'fixed' | 'per_sqft' | 'per_type';
  amount?: number;
  typeAmounts?: Record<string, number>;
  active?: boolean;
};

export type HandlerInput = {
  category: string;
  /** Contact id or phone. */
  primary?: string | null;
  backup?: string | null;
  responseMinutes?: number;
  urgentResponseMinutes?: number;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const numStr = (v: unknown) =>
  typeof v === 'number' || typeof v === 'string' ? String(v) : null;

/** Colony setup: flats, people and roles, bill heads, complaint handlers, settings, import. */
@Injectable()
export class ColonyService {
  constructor(private readonly database: DatabaseService) {}

  private get db() {
    return this.database.db;
  }

  // ── Settings ──────────────────────────────────────────────────────────────

  private async orgSettings(orgId: string) {
    const [org] = await this.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    if (!org) throw new NotFoundException('Organization not found');
    return (org.settings ?? {}) as Record<string, unknown>;
  }

  async getSettings(orgId: string): Promise<ColonySettings> {
    return resolveColonySettings((await this.orgSettings(orgId)).colony);
  }

  async updateSettings(
    orgId: string,
    patch: Record<string, unknown>,
  ): Promise<ColonySettings> {
    const clean = validateColonySettingsPatch(patch);
    const prev = await this.orgSettings(orgId);
    const stored = (
      prev.colony && typeof prev.colony === 'object' ? prev.colony : {}
    ) as Record<string, unknown>;
    const merged: Record<string, unknown> = { ...stored, ...clean };
    if (clean.lateFee)
      merged.lateFee = {
        ...(stored.lateFee ?? {}),
        ...clean.lateFee,
      };
    if (clean.quietHours)
      merged.quietHours = {
        ...(stored.quietHours ?? {}),
        ...clean.quietHours,
      };
    await this.db
      .update(organizations)
      .set({
        settings: sql`COALESCE(${organizations.settings}, '{}'::jsonb) || jsonb_build_object('colony', ${JSON.stringify(merged)}::jsonb)`,
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, orgId));
    return resolveColonySettings(merged);
  }

  // ── Units ─────────────────────────────────────────────────────────────────

  async listUnits(
    orgId: string,
    opts: { q?: string; includeInactive?: boolean } = {},
  ) {
    const rows = await this.db
      .select()
      .from(colonyUnits)
      .where(
        and(
          eq(colonyUnits.organizationId, orgId),
          opts.includeInactive ? undefined : eq(colonyUnits.active, true),
        ),
      )
      .orderBy(asc(colonyUnits.tower), asc(colonyUnits.flatNo));
    const counts = await this.db
      .select({ unitId: colonyContacts.unitId, n: sql<number>`count(*)::int` })
      .from(colonyContacts)
      .where(
        and(
          eq(colonyContacts.organizationId, orgId),
          eq(colonyContacts.active, true),
        ),
      )
      .groupBy(colonyContacts.unitId);
    const byUnit = new Map(counts.map((c) => [c.unitId, c.n]));
    const q = (opts.q ?? '').trim().toUpperCase();
    return rows
      .filter((u) => !q || u.code.includes(q))
      .map((u) => ({
        ...u,
        areaSqft: u.areaSqft === null ? null : Number(u.areaSqft),
        openingDue: Number(u.openingDue),
        people: byUnit.get(u.id) ?? 0,
      }));
  }

  /** Creates or updates flats by code (tower + flat). */
  async upsertUnits(orgId: string, input: UnitInput[]) {
    if (!Array.isArray(input) || !input.length)
      throw new BadRequestException('units must be a non-empty list');
    if (input.length > 5000)
      throw new BadRequestException('At most 5000 flats at a time');
    let created = 0;
    let updated = 0;
    const out: { code: string; id: string }[] = [];
    for (const u of input) {
      if (!u || typeof u.flat !== 'string' || !u.flat.trim())
        throw new BadRequestException('Every flat needs "flat"');
      const tower = u.tower?.trim() ? u.tower.trim().toUpperCase() : null;
      const code = unitCode(tower, u.flat);
      const flatNo = u.flat.trim().toUpperCase();
      const values = {
        organizationId: orgId,
        code,
        tower,
        flatNo,
        ...(u.unitType !== undefined
          ? { unitType: u.unitType?.trim() || null }
          : {}),
        ...(u.areaSqft !== undefined ? { areaSqft: numStr(u.areaSqft) } : {}),
        ...(u.openingDue !== undefined && u.openingDue !== null
          ? { openingDue: String(u.openingDue) }
          : {}),
        ...(u.active !== undefined ? { active: u.active } : {}),
      };
      const [existing] = await this.db
        .select({ id: colonyUnits.id })
        .from(colonyUnits)
        .where(
          and(
            eq(colonyUnits.organizationId, orgId),
            eq(colonyUnits.code, code),
          ),
        )
        .limit(1);
      if (existing) {
        await this.db
          .update(colonyUnits)
          .set({ ...values, updatedAt: new Date() })
          .where(eq(colonyUnits.id, existing.id));
        updated++;
        out.push({ code, id: existing.id });
      } else {
        const [row] = await this.db
          .insert(colonyUnits)
          .values(values)
          .returning({ id: colonyUnits.id });
        created++;
        out.push({ code, id: row.id });
      }
    }
    return { created, updated, units: out };
  }

  private async unitIdByCode(
    orgId: string,
    ref: string | null | undefined,
  ): Promise<string | null> {
    if (!ref || !ref.trim()) return null;
    if (UUID.test(ref)) return ref;
    const code = unitCode(null, ref);
    const [u] = await this.db
      .select({ id: colonyUnits.id })
      .from(colonyUnits)
      .where(
        and(eq(colonyUnits.organizationId, orgId), eq(colonyUnits.code, code)),
      )
      .limit(1);
    if (!u)
      throw new BadRequestException(
        `Unknown flat "${ref}". Add it first (flats list).`,
      );
    return u.id;
  }

  // ── Contacts ──────────────────────────────────────────────────────────────

  async listContacts(
    orgId: string,
    opts: {
      unit?: string;
      role?: string;
      q?: string;
      includeInactive?: boolean;
    } = {},
  ) {
    const unitId = opts.unit ? await this.unitIdByCode(orgId, opts.unit) : null;
    const rows = await this.db
      .select({
        id: colonyContacts.id,
        name: colonyContacts.name,
        phone: colonyContacts.phone,
        roles: colonyContacts.roles,
        trade: colonyContacts.trade,
        active: colonyContacts.active,
        unitId: colonyContacts.unitId,
        unit: colonyUnits.code,
        customerId: colonyContacts.customerId,
      })
      .from(colonyContacts)
      .leftJoin(colonyUnits, eq(colonyUnits.id, colonyContacts.unitId))
      .where(
        and(
          eq(colonyContacts.organizationId, orgId),
          opts.includeInactive ? undefined : eq(colonyContacts.active, true),
          unitId ? eq(colonyContacts.unitId, unitId) : undefined,
          opts.role ? sql`${colonyContacts.roles} ? ${opts.role}` : undefined,
        ),
      )
      .orderBy(asc(colonyUnits.code), asc(colonyContacts.name));
    const q = (opts.q ?? '').trim().toLowerCase();
    return q
      ? rows.filter(
          (r) =>
            r.name.toLowerCase().includes(q) ||
            r.phone.includes(q) ||
            (r.unit ?? '').toLowerCase().includes(q),
        )
      : rows;
  }

  /** Finds or creates the customer row for a phone (the inbox and bot know people by it). */
  private async customerFor(
    orgId: string,
    phone: string,
    name: string,
  ): Promise<string> {
    const [c] = await this.db
      .select({ id: customers.id })
      .from(customers)
      .where(
        and(
          eq(customers.organizationId, orgId),
          eq(customers.phone, phone),
          isNull(customers.deletedAt),
        ),
      )
      .limit(1);
    if (c) return c.id;
    const [created] = await this.db
      .insert(customers)
      .values({ organizationId: orgId, phone, name })
      .onConflictDoNothing()
      .returning({ id: customers.id });
    if (created) return created.id;
    const [again] = await this.db
      .select({ id: customers.id })
      .from(customers)
      .where(
        and(
          eq(customers.organizationId, orgId),
          eq(customers.phone, phone),
          isNull(customers.deletedAt),
        ),
      )
      .limit(1);
    return again.id;
  }

  /** Adds people or updates them (matched by phone + flat). Roles given replace the old roles. */
  async upsertContacts(orgId: string, input: ContactInput[]) {
    if (!Array.isArray(input) || !input.length)
      throw new BadRequestException('contacts must be a non-empty list');
    if (input.length > 5000)
      throw new BadRequestException('At most 5000 people at a time');
    let created = 0;
    let updated = 0;
    const out: { id: string; phone: string; unit: string | null }[] = [];
    for (const c of input) {
      const phone = normalizePhoneNumber(String(c?.phone ?? ''));
      if (phone.length < 10)
        throw new BadRequestException(
          `"${c?.phone}" is not a valid phone number`,
        );
      const roles = (c.roles ?? []).map((r) => String(r).trim().toLowerCase());
      const unknown = roles.filter(
        (r) => !(COLONY_ROLES as readonly string[]).includes(r),
      );
      if (unknown.length)
        throw new BadRequestException(
          `Unknown role: ${unknown.join(', ')}. Roles: ${COLONY_ROLES.join(', ')}`,
        );
      const unitId = await this.unitIdByCode(orgId, c.unit ?? null);
      const [existing] = await this.db
        .select()
        .from(colonyContacts)
        .where(
          and(
            eq(colonyContacts.organizationId, orgId),
            eq(colonyContacts.phone, phone),
            unitId
              ? eq(colonyContacts.unitId, unitId)
              : isNull(colonyContacts.unitId),
          ),
        )
        .limit(1);
      const name =
        c.name?.trim() || existing?.name || `Contact ${phone.slice(-4)}`;
      const customerId =
        existing?.customerId ?? (await this.customerFor(orgId, phone, name));
      if (existing) {
        await this.db
          .update(colonyContacts)
          .set({
            name,
            customerId,
            ...(c.roles ? { roles: roles as ColonyRole[] } : {}),
            ...(c.trade !== undefined
              ? { trade: c.trade?.trim().toLowerCase() || null }
              : {}),
            ...(c.active !== undefined ? { active: c.active } : {}),
            updatedAt: new Date(),
          })
          .where(eq(colonyContacts.id, existing.id));
        updated++;
        out.push({ id: existing.id, phone, unit: c.unit ?? null });
      } else {
        if (!roles.length)
          throw new BadRequestException(
            `${name} (${phone}) needs at least one role`,
          );
        const [row] = await this.db
          .insert(colonyContacts)
          .values({
            organizationId: orgId,
            customerId,
            unitId,
            name,
            phone,
            roles: roles as ColonyRole[],
            trade: c.trade?.trim().toLowerCase() || null,
            active: c.active ?? true,
          })
          .returning({ id: colonyContacts.id });
        created++;
        out.push({ id: row.id, phone, unit: c.unit ?? null });
      }
    }
    return { created, updated, contacts: out };
  }

  /** Stops a person being part of the colony (kept for history). */
  async deactivateContact(orgId: string, id: string) {
    const [row] = await this.db
      .update(colonyContacts)
      .set({ active: false, updatedAt: new Date() })
      .where(
        and(
          eq(colonyContacts.organizationId, orgId),
          eq(colonyContacts.id, id),
        ),
      )
      .returning({ id: colonyContacts.id });
    if (!row) throw new NotFoundException('Contact not found');
    return { ok: true };
  }

  /** Who is this phone in the colony: flats and roles (what the colony bot will use). */
  async resolvePhone(orgId: string, rawPhone: string) {
    const phone = normalizePhoneNumber(String(rawPhone ?? ''));
    if (phone.length < 10)
      throw new BadRequestException('A valid phone number is needed');
    const rows = await this.db
      .select({
        id: colonyContacts.id,
        name: colonyContacts.name,
        roles: colonyContacts.roles,
        trade: colonyContacts.trade,
        unit: colonyUnits.code,
      })
      .from(colonyContacts)
      .leftJoin(colonyUnits, eq(colonyUnits.id, colonyContacts.unitId))
      .where(
        and(
          eq(colonyContacts.organizationId, orgId),
          eq(colonyContacts.phone, phone),
          eq(colonyContacts.active, true),
        ),
      );
    return {
      phone,
      known: rows.length > 0,
      name: rows[0]?.name ?? null,
      roles: [...new Set(rows.flatMap((r) => r.roles ?? []))],
      flats: rows
        .filter((r) => r.unit)
        .map((r) => ({ unit: r.unit, roles: r.roles })),
      trade: rows.find((r) => r.trade)?.trade ?? null,
    };
  }

  // ── Bill heads ────────────────────────────────────────────────────────────

  async getBillHeads(orgId: string) {
    const rows = await this.db
      .select()
      .from(colonyBillHeads)
      .where(
        and(
          eq(colonyBillHeads.organizationId, orgId),
          eq(colonyBillHeads.active, true),
        ),
      )
      .orderBy(asc(colonyBillHeads.sortOrder), asc(colonyBillHeads.name));
    return rows.map((r) => ({ ...r, amount: Number(r.amount) }));
  }

  /** Replaces the bill heads with this list (old ones are switched off, not deleted). */
  async setBillHeads(orgId: string, input: BillHeadInput[]) {
    if (!Array.isArray(input))
      throw new BadRequestException('billHeads must be a list');
    const names = new Set<string>();
    for (const h of input) {
      if (!h?.name?.trim())
        throw new BadRequestException('Every bill head needs a name');
      const key = h.name.trim().toLowerCase();
      if (names.has(key))
        throw new BadRequestException(`"${h.name}" is listed twice`);
      names.add(key);
      const rule = h.rule ?? 'fixed';
      if (!['fixed', 'per_sqft', 'per_type'].includes(rule))
        throw new BadRequestException(
          `${h.name}: rule must be fixed, per_sqft or per_type`,
        );
      if (rule !== 'per_type' && (typeof h.amount !== 'number' || h.amount < 0))
        throw new BadRequestException(`${h.name}: amount must be 0 or more`);
      if (rule === 'per_type') {
        const ta = h.typeAmounts ?? {};
        if (
          !Object.keys(ta).length ||
          Object.values(ta).some((v) => typeof v !== 'number' || v < 0)
        ) {
          throw new BadRequestException(
            `${h.name}: typeAmounts needs an amount for each flat type, e.g. {"2BHK": 2500}`,
          );
        }
      }
    }
    await this.db.transaction(async (tx) => {
      await tx
        .update(colonyBillHeads)
        .set({ active: false, updatedAt: new Date() })
        .where(eq(colonyBillHeads.organizationId, orgId));
      let i = 0;
      for (const h of input) {
        await tx.insert(colonyBillHeads).values({
          organizationId: orgId,
          name: h.name.trim(),
          rule: h.rule ?? 'fixed',
          amount: String(h.amount ?? 0),
          typeAmounts: h.typeAmounts ?? {},
          sortOrder: i++,
          active: h.active ?? true,
        });
      }
    });
    return this.getBillHeads(orgId);
  }

  // ── Complaint handlers ────────────────────────────────────────────────────

  async getHandlers(orgId: string) {
    const settings = await this.getSettings(orgId);
    const rows = await this.db
      .select()
      .from(colonyComplaintHandlers)
      .where(eq(colonyComplaintHandlers.organizationId, orgId));
    const ids = [
      ...new Set(
        rows
          .flatMap((r) => [r.primaryContactId, r.backupContactId])
          .filter(Boolean),
      ),
    ] as string[];
    const people = ids.length
      ? await this.db
          .select({
            id: colonyContacts.id,
            name: colonyContacts.name,
            phone: colonyContacts.phone,
            trade: colonyContacts.trade,
          })
          .from(colonyContacts)
          .where(inArray(colonyContacts.id, ids))
      : [];
    const byId = new Map(people.map((p) => [p.id, p]));
    const byCat = new Map(rows.map((r) => [r.category, r]));
    const cats = [
      ...new Set([
        ...settings.complaintCategories,
        ...rows.map((r) => r.category),
      ]),
    ];
    return cats.map((category) => {
      const r = byCat.get(category);
      return {
        category,
        primary: r?.primaryContactId
          ? (byId.get(r.primaryContactId) ?? null)
          : null,
        backup: r?.backupContactId
          ? (byId.get(r.backupContactId) ?? null)
          : null,
        responseMinutes: r?.responseMinutes ?? 120,
        urgentResponseMinutes: r?.urgentResponseMinutes ?? 30,
      };
    });
  }

  private async contactRef(
    orgId: string,
    ref: string | null | undefined,
  ): Promise<string | null> {
    if (!ref || !String(ref).trim()) return null;
    const v = String(ref).trim();
    if (UUID.test(v)) {
      const [c] = await this.db
        .select({ id: colonyContacts.id })
        .from(colonyContacts)
        .where(
          and(
            eq(colonyContacts.organizationId, orgId),
            eq(colonyContacts.id, v),
          ),
        )
        .limit(1);
      if (!c) throw new BadRequestException(`Unknown contact ${v}`);
      return c.id;
    }
    const phone = normalizePhoneNumber(v);
    const [c] = await this.db
      .select({ id: colonyContacts.id })
      .from(colonyContacts)
      .where(
        and(
          eq(colonyContacts.organizationId, orgId),
          eq(colonyContacts.phone, phone),
          eq(colonyContacts.active, true),
        ),
      )
      .limit(1);
    if (!c)
      throw new BadRequestException(
        `No colony contact with phone ${v}. Add the person first.`,
      );
    return c.id;
  }

  /** Sets who handles each category (only the categories given change). */
  async setHandlers(orgId: string, input: HandlerInput[]) {
    if (!Array.isArray(input) || !input.length)
      throw new BadRequestException('handlers must be a non-empty list');
    for (const h of input) {
      const category = String(h?.category ?? '')
        .trim()
        .toLowerCase();
      if (!category || category.length > 60)
        throw new BadRequestException('Every handler needs a category');
      for (const k of ['responseMinutes', 'urgentResponseMinutes'] as const) {
        const v = h[k];
        if (
          v !== undefined &&
          (!Number.isInteger(v) || v < 5 || v > 7 * 24 * 60)
        ) {
          throw new BadRequestException(
            `${category}: ${k} must be 5 to 10080 minutes`,
          );
        }
      }
      const primaryContactId = await this.contactRef(orgId, h.primary);
      const backupContactId = await this.contactRef(orgId, h.backup);
      await this.db
        .insert(colonyComplaintHandlers)
        .values({
          organizationId: orgId,
          category,
          primaryContactId,
          backupContactId,
          responseMinutes: h.responseMinutes ?? 120,
          urgentResponseMinutes: h.urgentResponseMinutes ?? 30,
        })
        .onConflictDoUpdate({
          target: [
            colonyComplaintHandlers.organizationId,
            colonyComplaintHandlers.category,
          ],
          set: {
            ...(h.primary !== undefined ? { primaryContactId } : {}),
            ...(h.backup !== undefined ? { backupContactId } : {}),
            ...(h.responseMinutes !== undefined
              ? { responseMinutes: h.responseMinutes }
              : {}),
            ...(h.urgentResponseMinutes !== undefined
              ? { urgentResponseMinutes: h.urgentResponseMinutes }
              : {}),
            updatedAt: new Date(),
          },
        });
    }
    // A new category becomes part of the list the bot classifies into.
    const settings = await this.getSettings(orgId);
    const cats = input.map((h) => String(h.category).trim().toLowerCase());
    const missing = cats.filter(
      (c) => !settings.complaintCategories.includes(c),
    );
    if (missing.length)
      await this.updateSettings(orgId, {
        complaintCategories: [...settings.complaintCategories, ...missing],
      });
    return this.getHandlers(orgId);
  }

  // ── Import ────────────────────────────────────────────────────────────────

  /** Reads a base64 .xlsx / .csv (or rows already read) into an import plan. */
  plan(input: {
    fileData?: string;
    fileName?: string;
    rows?: string[][];
  }): ImportPlan {
    let rows: string[][];
    if (Array.isArray(input.rows)) {
      rows = input.rows.map((r) =>
        Array.isArray(r) ? r.map((c) => String(c ?? '')) : [],
      );
    } else if (typeof input.fileData === 'string' && input.fileData) {
      const b64 = input.fileData.replace(/^data:[^,]*,/, '');
      const buf = Buffer.from(b64, 'base64');
      if (buf.length > 10 * 1024 * 1024)
        throw new BadRequestException('File is over 10 MB');
      const isCsv =
        /\.csv$/i.test(input.fileName ?? '') ||
        buf.subarray(0, 2).toString() !== 'PK';
      try {
        rows = isCsv
          ? readCsvRows(buf.toString('utf8'))
          : (readXlsxRows(buf)[0] ?? []);
      } catch (e: any) {
        throw new BadRequestException(
          `Could not read the file: ${e?.message ?? e}`,
        );
      }
    } else {
      throw new BadRequestException(
        'Send fileData (base64 .xlsx / .csv) or rows',
      );
    }
    return planColonyImport(rows);
  }

  /**
   * Import flats and people. dryRun (default true) only shows what would happen; with
   * dryRun=false the flats and people are saved (rows with errors are skipped).
   */
  async import(
    orgId: string,
    input: {
      fileData?: string;
      fileName?: string;
      rows?: string[][];
      dryRun?: boolean;
    },
  ) {
    const plan = this.plan(input);
    const existingUnits = new Set(
      (
        await this.db
          .select({ code: colonyUnits.code })
          .from(colonyUnits)
          .where(eq(colonyUnits.organizationId, orgId))
      ).map((u) => u.code),
    );
    const preview = {
      headers: plan.headers,
      flats: plan.units.length,
      newFlats: plan.units.filter((u) => !existingUnits.has(u.code)).length,
      people: plan.contacts.length,
      byRole: plan.contacts.reduce<Record<string, number>>((acc, c) => {
        for (const r of c.roles) acc[r] = (acc[r] ?? 0) + 1;
        return acc;
      }, {}),
      errors: plan.errors,
      sample: plan.contacts.slice(0, 10).map(({ row: _r, ...c }) => c),
    };
    if (input.dryRun !== false) return { dryRun: true, ...preview };
    const units = plan.units.length
      ? await this.upsertUnits(
          orgId,
          plan.units.map((u) => ({
            tower: u.tower,
            flat: u.flatNo,
            unitType: u.unitType,
            areaSqft: u.areaSqft,
            openingDue: u.openingDue,
          })),
        )
      : { created: 0, updated: 0 };
    const people = plan.contacts.length
      ? await this.upsertContacts(
          orgId,
          plan.contacts.map((c) => ({
            name: c.name,
            phone: c.phone,
            unit: c.unitCode,
            roles: c.roles,
            trade: c.trade,
          })),
        )
      : { created: 0, updated: 0 };
    return {
      dryRun: false,
      ...preview,
      saved: {
        flatsCreated: units.created,
        flatsUpdated: units.updated,
        peopleCreated: people.created,
        peopleUpdated: people.updated,
      },
    };
  }

  // ── Setup status ──────────────────────────────────────────────────────────

  /** The onboarding checklist (PRD 4.1 "done when"). */
  async status(orgId: string) {
    const db = this.db;
    const settings = await this.getSettings(orgId);
    const [
      [units],
      [people],
      [residentsNoFlat],
      [flatsNoResident],
      [heads],
      handlers,
      [numbers],
      committee,
    ] = await Promise.all([
      db
        .select({ n: sql<number>`count(*)::int` })
        .from(colonyUnits)
        .where(
          and(
            eq(colonyUnits.organizationId, orgId),
            eq(colonyUnits.active, true),
          ),
        ),
      db
        .select({ n: sql<number>`count(*)::int` })
        .from(colonyContacts)
        .where(
          and(
            eq(colonyContacts.organizationId, orgId),
            eq(colonyContacts.active, true),
          ),
        ),
      db
        .select({ n: sql<number>`count(*)::int` })
        .from(colonyContacts)
        .where(
          and(
            eq(colonyContacts.organizationId, orgId),
            eq(colonyContacts.active, true),
            isNull(colonyContacts.unitId),
            sql`(${colonyContacts.roles} ? 'resident_owner' OR ${colonyContacts.roles} ? 'resident_tenant')`,
          ),
        ),
      db
        .select({ n: sql<number>`count(*)::int` })
        .from(colonyUnits)
        .where(
          and(
            eq(colonyUnits.organizationId, orgId),
            eq(colonyUnits.active, true),
            sql`NOT EXISTS (SELECT 1 FROM colony_contacts c WHERE c.unit_id = ${colonyUnits.id} AND c.active)`,
          ),
        ),
      db
        .select({ n: sql<number>`count(*)::int` })
        .from(colonyBillHeads)
        .where(
          and(
            eq(colonyBillHeads.organizationId, orgId),
            eq(colonyBillHeads.active, true),
          ),
        ),
      this.getHandlers(orgId),
      db
        .select({ n: sql<number>`count(*)::int` })
        .from(whatsappInstances)
        .where(eq(whatsappInstances.organizationId, orgId)),
      db
        .select({ roles: colonyContacts.roles })
        .from(colonyContacts)
        .where(
          and(
            eq(colonyContacts.organizationId, orgId),
            eq(colonyContacts.active, true),
          ),
        ),
    ]);
    const roleSet = new Set<string>(committee.flatMap((c) => c.roles ?? []));
    const noHandler = handlers.filter((h) => !h.primary).map((h) => h.category);
    const checks = [
      { key: 'flats', ok: units.n > 0, detail: `${units.n} flats` },
      {
        key: 'residents',
        ok: units.n > 0 && flatsNoResident.n === 0,
        detail: `${flatsNoResident.n} flats with nobody linked`,
      },
      {
        key: 'residentsLinked',
        ok: residentsNoFlat.n === 0,
        detail: `${residentsNoFlat.n} residents without a flat`,
      },
      {
        key: 'committee',
        ok: roleSet.has('secretary') && roleSet.has('treasurer'),
        detail:
          ['secretary', 'treasurer', 'collector']
            .filter((r) => !roleSet.has(r))
            .join(', ') || 'all set',
      },
      { key: 'billHeads', ok: heads.n > 0, detail: `${heads.n} bill heads` },
      {
        key: 'handlers',
        ok: noHandler.length === 0,
        detail: noHandler.length
          ? `No handler: ${noHandler.join(', ')}`
          : 'every category has a handler',
      },
      {
        key: 'whatsapp',
        ok: numbers.n > 0,
        detail: `${numbers.n} WhatsApp numbers`,
      },
      {
        key: 'upi',
        ok: Boolean(settings.upiId),
        detail: settings.upiId || 'not set',
      },
    ];
    return {
      ready: checks.every((c) => c.ok),
      checks,
      counts: { flats: units.n, people: people.n },
    };
  }
}
