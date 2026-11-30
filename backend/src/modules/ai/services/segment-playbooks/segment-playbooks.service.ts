import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { LeadFieldsService } from '../../../leads/lead-fields/lead-fields.service.js';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { leads } from '../../../../core/database/schema/leads.js';
import { DatabaseService } from '../../../../core/database/database.service.js';
import {
  segmentPlaybooks,
  type SegmentRequiredField,
} from '../../../../core/database/schema/business_rules.js';
import {
  nurtureSegments,
  type SegmentClassificationCriteria,
  type SegmentPhoneRule,
} from '../../../../core/database/schema/nurture.js';
import {
  CUSTOMER_TYPE_MODES,
  CUSTOMER_TYPE_REPLY_TASKS,
  isCustomerTypeMode,
  normalizeCustomerTypeMode,
  normalizeCustomerTypeReplyTask,
  type CustomerTypeMode,
  type CustomerTypeReplyTask,
} from '../orchestration-v2/customer-type-mode.util.js';

export interface SegmentPlaybookInput {
  toneGuidance?: string | null;
  requiredFields?: SegmentRequiredField[];
  isActive?: boolean;
  /** sell (default) | collect (vendor / supplier: never pitch, record offerings) | ignore (AI pauses). */
  mode?: CustomerTypeMode;
  /** Contact writes while the AI is off: auto | off | low | normal (low / normal pass AI stop labels). */
  replyTask?: CustomerTypeReplyTask;
  /** Saved on the segment (classification_criteria.phoneRule); null removes the rule. */
  phoneRule?: SegmentPhoneRule | null;
  /**
   * Recognition criteria (classification_criteria). definedOnly semantics: a key you leave out is
   * untouched, null clears it, and a string list REPLACES the saved list (no merge).
   */
  keySignals?: string[] | null;
  exampleQuotes?: string[] | null;
  distinguishesFrom?: string | null;
  /** Chat labels / lead tags that mean this type; a matching rule, never sent to the model. */
  labelAliases?: string[] | null;
}

export const CRITERIA_LIMITS = {
  keySignals: { items: 12, chars: 120 },
  exampleQuotes: { items: 8, chars: 200 },
  labelAliases: { items: 12, chars: 60 },
  distinguishesFrom: { chars: 400 },
} as const;

const CRITERIA_LIST_KEYS = ['keySignals', 'exampleQuotes', 'labelAliases'] as const;

function normalizeCriteriaList(
  key: (typeof CRITERIA_LIST_KEYS)[number],
  value: unknown,
): string[] {
  if (!Array.isArray(value)) throw new BadRequestException(`${key} must be a list of strings`);
  const { items, chars } = CRITERIA_LIMITS[key];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of value) {
    const text = String(raw ?? '').trim().slice(0, chars);
    if (!text) continue;
    const k = text.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(text);
    if (out.length >= items) break;
  }
  return out;
}

/**
 * Applies a recognition-criteria patch to the saved criteria. Keys left undefined are untouched,
 * null removes the key, lists replace the saved list (trimmed, deduped, capped), text is capped.
 * phoneRule is handled by the caller (normalizePhoneRule) and passes through unchanged.
 */
export function mergeClassificationCriteria(
  current: SegmentClassificationCriteria | null | undefined,
  patch: Pick<SegmentPlaybookInput, 'keySignals' | 'exampleQuotes' | 'distinguishesFrom' | 'labelAliases'>,
): SegmentClassificationCriteria {
  const next: SegmentClassificationCriteria = { ...(current || {}) };
  for (const key of CRITERIA_LIST_KEYS) {
    if (patch[key] === undefined) continue;
    if (patch[key] === null) {
      delete next[key];
      continue;
    }
    const list = normalizeCriteriaList(key, patch[key]);
    if (list.length) next[key] = list;
    else delete next[key];
  }
  if (patch.distinguishesFrom !== undefined) {
    const text = String(patch.distinguishesFrom ?? '')
      .trim()
      .slice(0, CRITERIA_LIMITS.distinguishesFrom.chars);
    if (text) next.distinguishesFrom = text;
    else delete next.distinguishesFrom;
  }
  return next;
}

export const hasCriteriaPatch = (input: SegmentPlaybookInput): boolean =>
  input.keySignals !== undefined ||
  input.exampleQuotes !== undefined ||
  input.distinguishesFrom !== undefined ||
  input.labelAliases !== undefined;

const FIELD_TYPES = new Set(['string', 'number', 'boolean', 'enum', 'array']);
const FIELD_KEY = /^[a-zA-Z][a-zA-Z0-9_]{0,63}$/;

/** Validates and normalises an admin-edited required-fields list (it becomes a tool JSON schema). */
export function normalizeRequiredFields(
  fields: unknown,
): SegmentRequiredField[] {
  if (!Array.isArray(fields))
    throw new BadRequestException('requiredFields must be an array');
  const seen = new Set<string>();
  return fields.map((f: any, i) => {
    const key = String(f?.key ?? '').trim();
    if (!FIELD_KEY.test(key)) {
      throw new BadRequestException(
        `Field ${i + 1}: key "${key}" must start with a letter and use only letters, digits or _`,
      );
    }
    if (seen.has(key))
      throw new BadRequestException(`Field key "${key}" is used twice`);
    seen.add(key);
    const type = String(f?.type ?? 'string');
    if (!FIELD_TYPES.has(type))
      throw new BadRequestException(`Field "${key}": unknown type "${type}"`);
    const out: SegmentRequiredField = {
      key,
      label: String(f?.label ?? '').trim() || key,
      type: type as SegmentRequiredField['type'],
    };
    const description = String(f?.description ?? '').trim();
    if (description) out.description = description;
    if (type === 'enum') {
      const values = (Array.isArray(f?.enumValues) ? f.enumValues : [])
        .map((v: any) => String(v).trim())
        .filter(Boolean);
      if (!values.length)
        throw new BadRequestException(
          `Field "${key}": a choice field needs options`,
        );
      out.enumValues = [...new Set<string>(values)];
    }
    return out;
  });
}

const PHONE_RULE_TYPES = new Set(['not_country_code', 'country_code_in']);

/** Validates an admin-edited phone rule; returns null for "no rule". */
export function normalizePhoneRule(rule: unknown): SegmentPhoneRule | null {
  if (rule === null || rule === undefined) return null;
  const r = rule as any;
  if (!PHONE_RULE_TYPES.has(r?.type))
    throw new BadRequestException('Phone rule type is invalid');
  const codes = (Array.isArray(r.countryCodes) ? r.countryCodes : [])
    .map((c: any) => String(c).replace(/[\s+]/g, ''))
    .filter(Boolean);
  const bad = codes.find((c: string) => !/^\d{1,4}$/.test(c));
  if (bad)
    throw new BadRequestException(
      `"${bad}" is not a country calling code (1–4 digits, e.g. 91)`,
    );
  if (!codes.length)
    throw new BadRequestException('Phone rule needs at least one country code');
  return { type: r.type, countryCodes: [...new Set<string>(codes)] };
}

/**
 * Customer types (segments) + their playbook, for the AI Orchestration "Customer Types" tab.
 * The segment row (nurture vocab) says how the classifier RECOGNISES the type; the playbook says
 * what the AI does for it — the per-type script (toneGuidance) and the fields to collect.
 */
@Injectable()
export class SegmentPlaybooksService {
  constructor(
    private readonly db: DatabaseService,
    @Optional() private readonly leadFields?: LeadFieldsService,
  ) {}

  async list(organizationId: string) {
    const [segments, playbooks] = await Promise.all([
      this.db.db
        .select()
        .from(nurtureSegments)
        .where(eq(nurtureSegments.organizationId, organizationId))
        .orderBy(asc(nurtureSegments.sortOrder), asc(nurtureSegments.label)),
      this.db.db
        .select()
        .from(segmentPlaybooks)
        .where(eq(segmentPlaybooks.organizationId, organizationId)),
    ]);
    const bySegment = new Map(playbooks.map((p) => [p.segmentId, p]));
    const counts = await this.db.db
      .select({ segmentId: leads.segmentId, n: sql<number>`count(*)::int` })
      .from(leads)
      .where(
        and(eq(leads.organizationId, organizationId), isNull(leads.deletedAt)),
      )
      .groupBy(leads.segmentId);
    const leadCount = new Map(counts.map((c) => [c.segmentId, c.n]));
    return segments.map((s) => {
      const p = bySegment.get(s.id);
      return {
        segmentId: s.id,
        slug: s.slug,
        label: s.label,
        description: s.description,
        segmentActive: s.isActive,
        leadCount: leadCount.get(s.id) ?? 0,
        phoneRule: s.classificationCriteria?.phoneRule ?? null,
        criteria: {
          keySignals: s.classificationCriteria?.keySignals ?? [],
          exampleQuotes: s.classificationCriteria?.exampleQuotes ?? [],
          distinguishesFrom: s.classificationCriteria?.distinguishesFrom ?? null,
          labelAliases: s.classificationCriteria?.labelAliases ?? [],
        },
        playbook: p
          ? {
              id: p.id,
              toneGuidance: p.toneGuidance,
              requiredFields: p.requiredFields,
              isActive: p.isActive,
              mode: normalizeCustomerTypeMode(p.mode),
              replyTask: normalizeCustomerTypeReplyTask(p.replyTask),
              version: p.version,
              updatedAt: p.updatedAt,
            }
          : null,
      };
    });
  }

  /** Creates the segment's playbook on first save, otherwise updates it (version +1). */
  async upsert(
    organizationId: string,
    segmentId: string,
    input: SegmentPlaybookInput,
    userId?: string,
  ) {
    const [segment] = await this.db.db
      .select({
        id: nurtureSegments.id,
        classificationCriteria: nurtureSegments.classificationCriteria,
      })
      .from(nurtureSegments)
      .where(
        and(
          eq(nurtureSegments.id, segmentId),
          eq(nurtureSegments.organizationId, organizationId),
        ),
      )
      .limit(1);
    if (!segment) throw new NotFoundException('Customer type not found');

    // Customer-type fields may only use Lead Fields keys (or their old names) — checked before
    // anything is written.
    if (input.requiredFields !== undefined && this.leadFields) {
      const fields = normalizeRequiredFields(input.requiredFields);
      await this.leadFields.assertKnownKeys(
        organizationId,
        fields.map((f) => f.key),
      );
    }

    // Recognition criteria live on the segment row: phone rule + key signals / example quotes /
    // distinguishes-from / label aliases, written in one update.
    if (input.phoneRule !== undefined || hasCriteriaPatch(input)) {
      let criteria = mergeClassificationCriteria(segment.classificationCriteria, input);
      if (input.phoneRule !== undefined) {
        const phoneRule = normalizePhoneRule(input.phoneRule);
        const { phoneRule: _old, ...rest } = criteria;
        criteria = phoneRule ? { ...rest, phoneRule } : rest;
      }
      await this.db.db
        .update(nurtureSegments)
        .set({ classificationCriteria: criteria, updatedAt: new Date() })
        .where(eq(nurtureSegments.id, segmentId));
    }

    const patch: Partial<typeof segmentPlaybooks.$inferInsert> = {};
    if (input.toneGuidance !== undefined)
      patch.toneGuidance = input.toneGuidance?.trim() || null;
    if (input.requiredFields !== undefined)
      patch.requiredFields = normalizeRequiredFields(input.requiredFields);
    if (input.isActive !== undefined) patch.isActive = !!input.isActive;
    if (input.mode !== undefined) {
      if (!isCustomerTypeMode(input.mode)) {
        throw new BadRequestException(
          `mode must be one of ${CUSTOMER_TYPE_MODES.join(', ')}`,
        );
      }
      patch.mode = input.mode;
    }
    if (input.replyTask !== undefined) {
      if (!(CUSTOMER_TYPE_REPLY_TASKS as readonly string[]).includes(input.replyTask)) {
        throw new BadRequestException(
          `replyTask must be one of ${CUSTOMER_TYPE_REPLY_TASKS.join(', ')}`,
        );
      }
      patch.replyTask = input.replyTask;
    }
    // Criteria-only save (phone rule / signals / aliases): the playbook is unchanged, no version bump.
    if (!Object.keys(patch).length) return null;

    const [existing] = await this.db.db
      .select({ id: segmentPlaybooks.id, version: segmentPlaybooks.version })
      .from(segmentPlaybooks)
      .where(
        and(
          eq(segmentPlaybooks.organizationId, organizationId),
          eq(segmentPlaybooks.segmentId, segmentId),
        ),
      )
      .limit(1);

    if (existing) {
      const [row] = await this.db.db
        .update(segmentPlaybooks)
        .set({
          ...patch,
          version: existing.version + 1,
          updatedBy: userId ?? null,
          updatedAt: new Date(),
        })
        .where(eq(segmentPlaybooks.id, existing.id))
        .returning();
      return row;
    }
    const [row] = await this.db.db
      .insert(segmentPlaybooks)
      .values({
        organizationId,
        segmentId,
        ...patch,
        updatedBy: userId ?? null,
      })
      .returning();
    return row;
  }
}
