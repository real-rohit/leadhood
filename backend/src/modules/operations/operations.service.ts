import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { optionsFor, validateFieldAiMeta } from './ai/form-ai.util.js';
import { textOf } from '../../shared/utils/text-of.util.js';
import { eq } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  opsUnits,
  type OpsFieldDefinition,
  type OpsFileRef,
} from '../../core/database/schema/operations.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import {
  OPS_FLOWS_DATETIME_FIELDS_ORG,
  OPS_FLOWS_FORMULA_FIELDS_ORG,
  OPS_FLOWS_SELECT_OTHER_ORG,
  OPS_FLOWS_TRISTATE_BOOLEAN_ORG,
  opsFlowsFlags,
} from './ops-flows-flags.js';
import {
  OPS_COSTING_ORG,
  OPS_FORMS_CREATABLE_SELECT_ORG,
  OPS_FORMS_GROUP_INHERIT_ORG,
  OPS_FORMS_LOOKUP_ANSWER_PULL_ORG,
  opsFormsFlags,
} from './forms/ops-forms-flags.js';
import { withCostingStart } from './costing/ops-costing.util.js';
import {
  FORMULA_CANNOT_CALCULATE,
  evaluateFormula,
  orderFormulaFields,
  validateFormula,
  FormulaCycleError,
  type FormulaRowScope,
  type FormulaUnitCatalog,
} from './utils/formula.util.js';
import { parseDateTimeIso } from './utils/datetime.util.js';
import { normalizeOpsPhone } from './utils/ops-phone.util.js';
import {
  applyGroupInheritDefaults,
  flattenRepeatGroupsInPayload,
  opsRepeatSlotKey,
} from './utils/flatten-repeat-payload.util.js';
import { applyPushToRepeatGroupSlots } from './forms/push-to-subform.util.js';
import {
  numericUnitAnswerKey,
  parseFormNumber,
  parseNumericUnits,
  pickNumericUnit,
} from './utils/numeric-units.util.js';
import {
  evaluateShowIf,
  isDisplayFieldType,
  type ShowIfEvalOpts,
} from './utils/stage-graph.util.js';
import {
  assertGridDefinition,
  expandGridCells,
  flattenGridPayload,
  gridFormulaLists,
} from './utils/grid.util.js';

const OPS_ALLOWED_MIME = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/heic',
  'video/mp4',
  'video/webm',
  'video/quicktime',
  // Call recordings / voice notes.
  'audio/mpeg',
  'audio/mp3',
  'audio/mp4',
  'audio/x-m4a',
  'audio/m4a',
  'audio/aac',
  'audio/ogg',
  'audio/opus',
  'audio/wav',
  'audio/x-wav',
  'audio/webm',
  'audio/amr',
  'audio/3gpp',
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/plain',
]);

const OPS_MCP_MODULE_KEYS = new Set([
  'opsFormsLookup',
  'opsFormsHealth',
  'opsFormsWidgets',
  OPS_FORMS_LOOKUP_ANSWER_PULL_ORG,
  OPS_FORMS_GROUP_INHERIT_ORG,
  OPS_FORMS_CREATABLE_SELECT_ORG,
  OPS_FLOWS_SELECT_OTHER_ORG,
  OPS_FLOWS_FORMULA_FIELDS_ORG,
  OPS_FLOWS_TRISTATE_BOOLEAN_ORG,
  OPS_FLOWS_DATETIME_FIELDS_ORG,
  OPS_COSTING_ORG,
]);

/**
 * Unit list per referenced key, so formulas convert answers saved in another unit.
 * Formula fields are left out: their unit is a label on a computed number.
 */
function formulaUnitsByKey(
  fields: OpsFieldDefinition[],
  leaves: OpsFieldDefinition[],
  opts: {
    subformFields?: Record<string, OpsFieldDefinition[]>;
    parentFields?: OpsFieldDefinition[];
  },
): Record<string, string> {
  const out: Record<string, string> = {};
  const add = (list: OpsFieldDefinition[] | undefined, prefix: string) => {
    for (const f of list ?? []) {
      if (f.key && f.unit?.trim() && f.type !== 'formula') out[`${prefix}${f.key}`] = f.unit;
      if (f.fields?.length && f.type !== 'subform') add(f.fields, prefix);
    }
  };
  add(fields, '');
  add(leaves, '');
  for (const [key, list] of Object.entries(opts.subformFields ?? {})) add(list, `${key}.`);
  add(opts.parentFields, 'parent.');
  return out;
}

@Injectable()
export class OperationsService {
  private readonly logger = new Logger(OperationsService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly storage: StorageService,
  ) {}

  validateFieldTree(fields: OpsFieldDefinition[], stageId: string) {
    const numericKeys = new Set<string>();
    const collectNumeric = (list: OpsFieldDefinition[]) => {
      for (const f of list ?? []) {
        if ((f.type === 'integer' || f.type === 'number') && f.key) numericKeys.add(f.key);
        if (f.fields?.length) collectNumeric(f.fields);
      }
    };
    collectNumeric(fields);
    this.validateFieldTreeInner(fields, stageId, numericKeys);
    validateFieldAiMeta(fields);
    assertNoRepeatSlotClash(fields, stageId);
  }

  private validateFieldTreeInner(
    fields: OpsFieldDefinition[],
    stageId: string,
    numericKeys: Set<string>,
  ) {
    for (const field of fields) {
      if (!field.key?.trim()) {
        throw new BadRequestException(`Stage ${stageId} has a field without a key`);
      }
      if (isDisplayFieldType(field.type)) {
        if (field.type !== 'divider' && !field.label?.trim()) {
          throw new BadRequestException(`Stage ${stageId} has an invalid ${field.type} block`);
        }
        if (field.fields?.length) {
          this.validateFieldTreeInner(field.fields, stageId, numericKeys);
        }
        continue;
      }
      if (!field.label?.trim()) {
        throw new BadRequestException(`Stage ${stageId} has invalid field`);
      }
      if (field.type === 'group' && field.repeatFromField && !numericKeys.has(field.repeatFromField)) {
        throw new BadRequestException(
          `Stage ${stageId}: repeatable group "${field.label}" needs an integer/number field with key "${field.repeatFromField}"`,
        );
      }
      if (field.type === 'grid') {
        assertGridDefinition(field);
        continue;
      }
      if (field.type === 'subform') {
        if (!field.referenceFormId?.trim()) {
          throw new BadRequestException(`Stage ${stageId}: subform "${field.label}" must pick another form`);
        }
        continue;
      }
      if (field.fields?.length) {
        this.validateFieldTreeInner(field.fields, stageId, numericKeys);
      }
    }
  }

  /**
   * Builder check for formula fields: the expression parses, every `{key}` is a question
   * on this form (or a repeat slot of one), `{group.child}` names a repeat group child or a
   * question on the subform's form, and list refs sit only inside SUM/AVG/MIN/MAX/COUNT.
   * `{parent.x}` is accepted for any key, since the parent form is not known here.
   */
  validateFormulaFields(
    fields: OpsFieldDefinition[],
    subformFields: Record<string, OpsFieldDefinition[]> = {},
  ) {
    const known = new Set<string>();
    const lists = new Set<string>();
    const slotPatterns: RegExp[] = [];
    const formulas: OpsFieldDefinition[] = [];
    const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const slotPattern = (key: string) => {
      const marker = key.includes('__n__') ? '__n__' : key.includes('__slot__') ? '__slot__' : null;
      if (marker) {
        const [a, b] = key.split(marker);
        return new RegExp(`^${escape(a)}\\d+${escape(b ?? '')}$`);
      }
      return new RegExp(`^${escape(key)}${key.endsWith('_') ? '' : '_'}\\d+$`);
    };
    const leafKeys = (list: OpsFieldDefinition[], into: (key: string) => void) => {
      for (const f of list ?? []) {
        if (f.key && !isDisplayFieldType(f.type)) into(f.key);
        if (f.fields?.length) leafKeys(f.fields, into);
      }
    };
    const walk = (list: OpsFieldDefinition[]) => {
      for (const f of list ?? []) {
        if (!f.key) continue;
        if (f.type === 'subform') {
          for (const child of subformFields[f.key] ?? []) {
            leafKeys([child], (k) => lists.add(`${f.key}.${k}`));
          }
          continue;
        }
        if (f.type === 'grid') {
          for (const cell of expandGridCells(f)) known.add(cell.key);
          for (const col of f.gridColumns ?? []) if (col.key) lists.add(`${f.key}.${col.key}`);
          continue;
        }
        if (!isDisplayFieldType(f.type)) known.add(f.key);
        if (f.type === 'formula') formulas.push(f);
        if (f.type === 'group' && (f.repeatFromField || f.repeatMode === 'manual')) {
          for (const child of f.fields ?? []) {
            if (!child.key || isDisplayFieldType(child.type)) continue;
            lists.add(`${f.key}.${child.key}`);
            slotPatterns.push(slotPattern(child.key));
          }
        }
        if (f.fields?.length) walk(f.fields);
      }
    };
    walk(fields);
    for (const field of formulas) {
      const expression = String(field.expression ?? '').trim();
      // A formula still being written in the builder may be saved blank.
      if (!expression) continue;
      const refs = [...expression.matchAll(/\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}/g)].map((m) => m[1]);
      const slotRefs = refs.filter((k) => !known.has(k) && slotPatterns.some((re) => re.test(k)));
      const result = validateFormula(expression, [...known, ...slotRefs], lists);
      if (result.ok) continue;
      const label = field.label || field.key;
      if (result.error === 'unknown_key') {
        throw new BadRequestException(
          `The formula for "${label}" uses {${result.key}}, which is not a question on this form`,
        );
      }
      if (result.error === 'list_outside_aggregate') {
        throw new BadRequestException(
          `In the formula for "${label}", a list ({group.question}) can only be used inside SUM, AVG, MIN, MAX or COUNT`,
        );
      }
      throw new BadRequestException(`The formula for "${label}" is invalid: ${result.message}`);
    }
  }

  /** The org unit list as a formula catalog (unit name, code or alias → family + factor). */
  async formulaUnitCatalog(orgId: string): Promise<FormulaUnitCatalog | undefined> {
    try {
      const rows = await this.db.db
        .select({
          code: opsUnits.code,
          label: opsUnits.label,
          family: opsUnits.family,
          factor: opsUnits.factor,
          aliases: opsUnits.aliases,
        })
        .from(opsUnits)
        .where(eq(opsUnits.organizationId, orgId));
      if (!rows.length) return undefined;
      const catalog: FormulaUnitCatalog = {};
      for (const row of rows) {
        const entry = { family: row.family, factor: Number(row.factor) };
        for (const name of [row.code, row.label, ...(row.aliases ?? [])]) {
          const key = String(name ?? '').trim().toLowerCase();
          if (key && !Object.prototype.hasOwnProperty.call(catalog, key)) catalog[key] = entry;
        }
      }
      return catalog;
    } catch {
      this.logger.debug(`unit catalog fallback for ${orgId}`);
      return undefined;
    }
  }

  private isFieldVisible(
    field: OpsFieldDefinition,
    values: Record<string, unknown>,
    opts?: ShowIfEvalOpts,
  ): boolean {
    return evaluateShowIf(field.showIf, values, opts);
  }

  collectVisibleLeaves(
    fields: OpsFieldDefinition[],
    payload: Record<string, unknown>,
    showIf?: ShowIfEvalOpts,
    /** Filled with each expanded row field's formula scope and each repeat group's row count. */
    scopes?: { rows: Map<string, FormulaRowScope>; repeats: Record<string, number> },
  ): OpsFieldDefinition[] {
    const out: OpsFieldDefinition[] = [];
    const repeatKey = opsRepeatSlotKey;
    const walk = (list: OpsFieldDefinition[]) => {
      for (const field of list ?? []) {
        if (!this.isFieldVisible(field, payload, showIf)) continue;
        if (field.type === 'subform') continue;
        if (field.type === 'grid') {
          out.push(...expandGridCells(field));
          continue;
        }
        if (field.type === 'group') {
          const isManual = field.repeatMode === 'manual';
          const cap = field.repeatMax ?? 50;
          let inferred = 0;
          for (const child of field.fields ?? []) {
            for (let i = 1; i <= cap; i++) {
              const k = repeatKey(child.key, i);
              const v = payload[k];
              if (v !== undefined && v !== null && v !== '') {
                inferred = Math.max(inferred, i);
              }
            }
          }
          const storedRepeat = Number(payload[`__repeat_${field.key}`]) || 0;
          if (field.repeatFromField || isManual || inferred > 0 || storedRepeat > 0) {
            let count = 0;
            if (field.repeatFromField && field.repeatMode !== 'manual') {
              count = Number(payload[field.repeatFromField]) || 0;
            } else {
              const rawCount = field.repeatFromField
                ? payload[field.repeatFromField]
                : payload[`__repeat_${field.key}`];
              count = Math.max(Number(rawCount) || 0, inferred, storedRepeat);
            }
            count = Math.min(Math.max(count, 0), cap);
            // A row holds its questions and their follow-up questions (slab count →
            // length, height), all saved in the row's slot.
            const rowKeys: string[] = [];
            const collectRowKeys = (list: OpsFieldDefinition[] | undefined) => {
              for (const child of list ?? []) {
                if (!child?.key) continue;
                rowKeys.push(child.key);
                if (child.type !== 'group' && child.type !== 'subform') {
                  collectRowKeys(child.fields);
                }
              }
            };
            collectRowKeys(field.fields);
            const groupKeys = rowKeys;
            if (scopes) scopes.repeats[field.key] = count;
            for (let i = 1; i <= count; i++) {
              // "Show when" inside a row reads that row's own answers.
              const rowValues: Record<string, unknown> = { ...payload };
              for (const key of rowKeys) {
                const slot = repeatKey(key, i);
                if (Object.prototype.hasOwnProperty.call(payload, slot)) {
                  rowValues[key] = payload[slot];
                }
              }
              const expandRow = (list: OpsFieldDefinition[] | undefined) => {
                for (const child of list ?? []) {
                  if (!child?.key) continue;
                  const expanded = {
                    ...child,
                    key: repeatKey(child.key, i),
                    label: `${child.label} (${i})`,
                  };
                  if (!this.isFieldVisible(expanded, rowValues, showIf)) continue;
                  if (isDisplayFieldType(expanded.type)) continue;
                  scopes?.rows.set(expanded.key, {
                    groupKeys,
                    index: i,
                    group: field.key,
                    baseKey: child.key,
                  });
                  out.push(expanded);
                  if (child.type !== 'group' && child.type !== 'subform') {
                    expandRow(child.fields);
                  }
                }
              };
              expandRow(field.fields);
            }
          } else {
            walk(field.fields ?? []);
          }
          continue;
        }
        if (isDisplayFieldType(field.type)) continue;
        out.push(field);
        if (field.fields?.length) walk(field.fields);
      }
    };
    walk(fields);
    return out;
  }

  validatePayload(
    fields: OpsFieldDefinition[],
    payload: Record<string, unknown>,
    _fanOutPrefix = 'next_assignee_',
    orgId?: string,
    opts?: {
      showIf?: ShowIfEvalOpts;
      formula?: boolean;
      tristateBoolean?: boolean;
      datetime?: boolean;
      groupInherit?: boolean;
      /** Subform field key → row answers, for `{sub.child}` in this form's formulas. */
      subformRows?: Record<string, Record<string, unknown>[]>;
      /** Subform field key → the subform's fields (their units for `{sub.child}`). */
      subformFields?: Record<string, OpsFieldDefinition[]>;
      /** This form is a subform row: the parent entry's answers for `{parent.key}`. */
      parent?: Record<string, unknown>;
      parentFields?: OpsFieldDefinition[];
      /** Org unit catalog: answers saved in another unit are converted for formulas. */
      unitCatalog?: FormulaUnitCatalog;
      /** A required formula that cannot calculate yet does not fail (first pass of rows). */
      formulaLenient?: boolean;
    },
  ) {
    payload = flattenRepeatGroupsInPayload(fields, payload);
    payload = flattenGridPayload(fields, payload);
    if (opts?.groupInherit) {
      payload = applyGroupInheritDefaults(fields, payload);
    }
    payload = applyPushToRepeatGroupSlots(fields, payload);
    const out: Record<string, unknown> = {};
    const scopes = { rows: new Map<string, FormulaRowScope>(), repeats: {} as Record<string, number> };
    const leaves = this.collectVisibleLeaves(fields, payload, opts?.showIf, scopes);
    const isEmpty = (raw: unknown) =>
      raw === undefined ||
      raw === null ||
      raw === '' ||
      (Array.isArray(raw) && raw.length === 0);
    const keepUnit = (field: OpsFieldDefinition) => {
      const chosen = pickNumericUnit(
        parseNumericUnits(field.unit),
        payload[numericUnitAnswerKey(field.key)],
      );
      if (chosen) out[numericUnitAnswerKey(field.key)] = chosen;
    };

    for (const field of leaves) {
      const raw = payload[field.key];
      if (opts?.formula && field.type === 'formula') continue;
      // Server-filled answers (running number, totals over linked entries) pass as stored.
      if (field.type === 'autonumber' || field.type === 'rollup') {
        if (!isEmpty(raw)) out[field.key] = raw;
        continue;
      }
      if (opts?.tristateBoolean && field.type === 'boolean') {
        if (raw === true || raw === false) out[field.key] = raw;
        else if (raw === 'true' || raw === 'false') out[field.key] = raw === 'true';
        else out[field.key] = null;
        continue;
      }
      if (field.required && isEmpty(raw)) {
        throw new BadRequestException(`Field "${field.label}" is required`);
      }
      if (isEmpty(raw)) continue;

      switch (field.type) {
        case 'file':
          out[field.key] = this.parseFileAnswer(field, raw, orgId);
          break;
        case 'number':
        case 'integer': {
          const n = parseFormNumber(raw);
          // The limits are in the field's (first) unit: say it, so a kg
          // answer on a ton field is obvious.
          const units = parseNumericUnits(field.unit);
          const unit = units[0];
          const inUnit = unit ? ` (${unit})` : '';
          // The unit is only a label the worker picks (nothing is converted).
          // The min/max are set in the first unit, so they only apply when the
          // worker kept that unit; 300 Gram on a "max 20 Kg" field is fine.
          const chosenUnit = pickNumericUnit(units, payload[numericUnitAnswerKey(field.key)]);
          const checkLimits = !unit || chosenUnit === unit;
          if (Number.isNaN(n)) {
            throw new BadRequestException(
              `"${field.label}" must be a number${inUnit}, e.g. 1234.5`,
            );
          }
          if (checkLimits && field.min !== undefined && n < field.min) {
            throw new BadRequestException(`"${field.label}" must be greater than or equal to ${field.min}${inUnit}`);
          }
          if (checkLimits && field.max !== undefined && n > field.max) {
            throw new BadRequestException(`"${field.label}" must be less than or equal to ${field.max}${inUnit}`);
          }
          out[field.key] = field.type === 'integer' ? Math.trunc(n) : n;
          keepUnit(field);
          break;
        }
        case 'boolean':
          out[field.key] = Boolean(raw);
          break;
        case 'time': {
          const t = String(raw).trim().match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
          if (!t) throw new BadRequestException('Time must be written as HH:MM');
          out[field.key] = `${t[1].padStart(2, '0')}:${t[2]}`;
          break;
        }
        case 'rating': {
          const n = Number(raw);
          const max = field.max && field.max >= 2 ? Math.min(field.max, 10) : 5;
          if (!Number.isInteger(n) || n < 1 || n > max)
            throw new BadRequestException('Rating is out of range');
          out[field.key] = n;
          break;
        }
        case 'location': {
          const v = (typeof raw === 'string' ? (() => { try { return JSON.parse(raw); } catch { return null; } })() : raw) as
            | { lat?: unknown; lng?: unknown; accuracy?: unknown }
            | null;
          const lat = Number(v?.lat);
          const lng = Number(v?.lng);
          if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180)
            throw new BadRequestException('Location must have a valid latitude and longitude');
          const acc = Number(v?.accuracy);
          out[field.key] = Number.isFinite(acc) ? { lat, lng, accuracy: acc } : { lat, lng };
          break;
        }
        case 'select': {
          const list = optionsFor(field, payload);
          const value = String(raw);
          if (field.optionsFrom && list && list.length && !list.includes(value))
            throw new BadRequestException('This option does not fit the answer it depends on');
          out[field.key] = value;
          break;
        }
        case 'datetime':
          if (opts?.datetime) {
            const iso = parseDateTimeIso(raw);
            if (!iso) {
              throw new BadRequestException(`"${field.label}" must be a date and time`);
            }
            out[field.key] = iso;
            break;
          }
          out[field.key] = String(raw);
          break;
        case 'phone': {
          const phone = normalizeOpsPhone(raw, field.phoneCountrySelect === true);
          if (!phone) {
            throw new BadRequestException(
              field.phoneCountrySelect
                ? `"${field.label}" must be a valid phone number with country code`
                : `"${field.label}" must be a valid 10-digit phone number`,
            );
          }
          out[field.key] = phone;
          break;
        }
        case 'multiselect':
          out[field.key] = Array.isArray(raw) ? raw : [String(raw)];
          break;
        case 'assignee': {
          const id = String(raw);
          const allowed = field.assigneeUserIds?.filter(Boolean);
          if (allowed?.length && !allowed.includes(id)) {
            throw new BadRequestException(
              `"${field.label}" must be one of the workers allowed on this question`,
            );
          }
          out[field.key] = id;
          break;
        }
        case 'lookup': {
          const id = String(raw).trim();
          if (
            !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)
          ) {
            throw new BadRequestException(`"${field.label}" must be a valid submission`);
          }
          out[field.key] = id;
          const filterSidecar = textOf(payload[`${field.key}__filter`]).trim();
          if (filterSidecar) out[`${field.key}__filter`] = filterSidecar;
          break;
        }
        default:
          out[field.key] = String(raw);
          if (field.type === 'formula') keepUnit(field);
      }
    }
    for (const [key, value] of Object.entries(payload)) {
      if (key.startsWith('__repeat_') && value !== undefined && value !== null && value !== '') {
        const n = Number(value);
        if (!Number.isNaN(n) && n > 0) out[key] = Math.trunc(n);
      }
    }
    if (opts?.formula) {
      const formulaFields = leaves.filter((field) => field.type === 'formula');
      let ordered: OpsFieldDefinition[];
      try {
        ordered = orderFormulaFields(formulaFields, (f) => scopes.rows.get(f.key), opsRepeatSlotKey);
      } catch (err) {
        if (err instanceof FormulaCycleError) {
          throw new BadRequestException(err.message);
        }
        throw err;
      }
      const unitsByKey = formulaUnitsByKey(fields, leaves, opts);
      for (const field of ordered) {
        const result = evaluateFormula(
          field.expression ?? '',
          { ...payload, ...out },
          {
            row: scopes.rows.get(field.key),
            repeats: scopes.repeats,
            lists: { ...gridFormulaLists(fields, { ...payload, ...out }), ...opts.subformRows },
            parent: opts.parent,
            unitsByKey,
            catalog: opts.unitCatalog,
            slotKey: opsRepeatSlotKey,
          },
        );
        if (result.ok) {
          out[field.key] = result.value;
          keepUnit(field);
          continue;
        }
        if (field.required && !opts.formulaLenient) {
          throw new BadRequestException(`"${field.label}": ${FORMULA_CANNOT_CALCULATE}`);
        }
      }
    }
    // Number questions left empty that say how to work them out ("emptyFormula").
    for (const field of leaves) {
      const expr = field.emptyFormula?.trim();
      if (!expr || (field.type !== 'number' && field.type !== 'integer')) continue;
      const current = out[field.key];
      if (current !== undefined && current !== null && current !== '') continue;
      const result = evaluateFormula(
        expr,
        { ...payload, ...out },
        { row: scopes.rows.get(field.key), repeats: scopes.repeats, slotKey: opsRepeatSlotKey },
      );
      const n = result.ok ? Number(result.value) : NaN;
      if (!Number.isFinite(n)) continue;
      out[field.key] = field.type === 'integer' ? Math.round(n) : Math.round(n * 100) / 100;
      keepUnit(field);
    }
    return out;
  }

  private parseFileAnswer(field: OpsFieldDefinition, raw: unknown, orgId?: string): OpsFileRef[] {
    if (!Array.isArray(raw)) {
      throw new BadRequestException(`"${field.label}" must be a list of files`);
    }
    const maxFiles = Math.min(Math.max(field.maxFiles ?? 3, 1), 10);
    if (raw.length > maxFiles) {
      throw new BadRequestException(`"${field.label}" allows at most ${maxFiles} file(s)`);
    }
    const accept = field.accept ?? 'any';
    const refs: OpsFileRef[] = [];
    for (const item of raw) {
      if (!item || typeof item !== 'object') {
        throw new BadRequestException(`"${field.label}" has an invalid file`);
      }
      const rec = item as Record<string, unknown>;
      const storageKey = textOf(rec.storageKey).replace(/^\/+/, '').trim();
      const mimeType = textOf(rec.mimeType).trim().toLowerCase();
      const fileName = textOf(rec.fileName).trim() || 'file';
      if (!storageKey || !mimeType) {
        throw new BadRequestException(`"${field.label}" has an incomplete file`);
      }
      if (orgId && !storageKey.startsWith(`ops/${orgId}/`)) {
        throw new BadRequestException(`"${field.label}" has an invalid file`);
      }
      if (accept === 'image' && !mimeType.startsWith('image/')) {
        throw new BadRequestException(`"${field.label}" only accepts images`);
      }
      if (accept === 'video' && !mimeType.startsWith('video/')) {
        throw new BadRequestException(`"${field.label}" only accepts videos`);
      }
      if (accept === 'audio' && !mimeType.startsWith('audio/')) {
        throw new BadRequestException(`"${field.label}" only accepts audio`);
      }
      refs.push({
        storageKey,
        mimeType,
        fileName,
        size: typeof rec.size === 'number' ? rec.size : undefined,
      });
    }
    return refs;
  }

  async uploadOpsMedia(
    orgId: string,
    body: {
      fileName?: string;
      mimeType?: string;
      fileData?: string;
      contextId?: string;
    },
  ): Promise<OpsFileRef> {
    const fileName = String(body.fileName ?? '').trim() || 'file';
    const mimeType = String(body.mimeType ?? 'application/octet-stream')
      .split(';')[0]
      .trim()
      .toLowerCase();
    if (!body.fileData) {
      throw new BadRequestException('fileData is required');
    }
    if (!OPS_ALLOWED_MIME.has(mimeType) && !mimeType.startsWith('image/') && !mimeType.startsWith('video/')) {
      throw new BadRequestException(`Unsupported file type: ${mimeType}`);
    }
    const buffer = Buffer.from(body.fileData, 'base64');
    if (!buffer.length) throw new BadRequestException('Empty file');
    const isImage = mimeType.startsWith('image/');
    const maxBytes = isImage ? 8 * 1024 * 1024 : 25 * 1024 * 1024;
    if (buffer.length > maxBytes) {
      throw new BadRequestException(isImage ? 'Image must be 8 MB or smaller' : 'File must be 25 MB or smaller');
    }
    const context =
      String(body.contextId ?? 'draft')
        .replace(/[^a-zA-Z0-9._-]/g, '_')
        .slice(0, 64) || 'draft';
    const uniqueName = this.storage.buildUniqueFileName(fileName, mimeType);
    const storageKey = this.storage.buildObjectKey('ops', orgId, context, uniqueName);
    await this.storage.uploadBuffer(storageKey, buffer, mimeType);
    return { storageKey, mimeType, fileName, size: buffer.length };
  }

  async getFlowFlags(orgId: string) {
    try {
      const settings = await this.loadOrgSettings(orgId);
      return opsFlowsFlags(settings);
    } catch {
      this.logger.debug(`flow flags fallback for ${orgId}`);
      return opsFlowsFlags(null);
    }
  }

  payloadValidationOpts(settings: Record<string, unknown> | null | undefined) {
    const flags = opsFlowsFlags(settings);
    const showIf: ShowIfEvalOpts = {};
    if (flags.tristateBoolean) showIf.distinguishUnsetBoolean = true;
    return {
      formula: flags.formulaFields,
      tristateBoolean: flags.tristateBoolean,
      datetime: flags.datetimeFields,
      showIf: flags.tristateBoolean ? showIf : undefined,
    };
  }

  async patchOpsEnabledModules(orgId: string, patch: Record<string, boolean>) {
    const entries = Object.entries(patch).filter(([key]) => OPS_MCP_MODULE_KEYS.has(key));
    if (!entries.length) {
      const settings = await this.loadOrgSettings(orgId);
      return { forms: opsFormsFlags(settings), flow: opsFlowsFlags(settings) };
    }
    const [org] = await this.db.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    const prev = (org?.settings ?? {}) as Record<string, unknown>;
    const modules = { ...((prev.enabledModules ?? {}) as Record<string, unknown>) };
    for (const [key, value] of entries) modules[key] = value;
    // Costing: remember the day it was first turned on (B5 "cost not fully known").
    const next = withCostingStart({ ...prev, enabledModules: modules }, new Date());
    await this.db.db
      .update(organizations)
      .set({ settings: next, updatedAt: new Date() })
      .where(eq(organizations.id, orgId));
    return { forms: opsFormsFlags(next), flow: opsFlowsFlags(next) };
  }

  private async loadOrgSettings(orgId: string): Promise<Record<string, unknown>> {
    const [org] = await this.db.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    return (org?.settings ?? {}) as Record<string, unknown>;
  }
}

/**
 * A repeat group's answers are saved one slot per row: `weight_1`, `weight_2`… So a row
 * question whose slot key is ALSO another question's key would silently overwrite it —
 * row 6 of "weight" (key `new_field`) writing over the "Machine" question (`new_field_6`).
 * It also makes the row count read wrong, since a filled `new_field_6` looks like row 6.
 * Caught when the form is saved, because once slips exist the damage is already done.
 */
export function assertNoRepeatSlotClash(
  fields: OpsFieldDefinition[],
  stageId: string,
) {
  const byKey = new Map<string, OpsFieldDefinition>();
  const walkAll = (list: OpsFieldDefinition[] | undefined) => {
    for (const f of list ?? []) {
      if (f?.key && !byKey.has(f.key)) byKey.set(f.key, f);
      if (f?.fields?.length) walkAll(f.fields);
    }
  };
  walkAll(fields);

  const rowQuestions = (group: OpsFieldDefinition): OpsFieldDefinition[] => {
    const out: OpsFieldDefinition[] = [];
    const walk = (list: OpsFieldDefinition[] | undefined) => {
      for (const c of list ?? []) {
        if (!c?.key || isDisplayFieldType(c.type)) continue;
        out.push(c);
        if (c.type !== 'group' && c.type !== 'subform') walk(c.fields);
      }
    };
    walk(group.fields);
    return out;
  };

  const groups: OpsFieldDefinition[] = [];
  const findGroups = (list: OpsFieldDefinition[] | undefined) => {
    for (const f of list ?? []) {
      if (
        f?.type === 'group' &&
        (f.repeatFromField || f.repeatMode === 'manual' || f.repeatMode === 'count_field')
      ) {
        groups.push(f);
      }
      if (f?.fields?.length) findGroups(f.fields);
    }
  };
  findGroups(fields);

  for (const group of groups) {
    const rows = group.repeatMax ?? 50;
    for (const child of rowQuestions(group)) {
      for (let i = 1; i <= rows; i++) {
        const slot = opsRepeatSlotKey(child.key, i);
        const clash = byKey.get(slot);
        if (!clash || clash === child) continue;
        throw new BadRequestException(
          `Stage ${stageId}: question "${child.label || child.key}" (key ${child.key}) repeats inside ` +
            `"${group.label || group.key}", so row ${i} would be saved as "${slot}" — the key already ` +
            `used by "${clash.label || clash.key}". Give one of them a different key.`,
        );
      }
    }
  }
}
