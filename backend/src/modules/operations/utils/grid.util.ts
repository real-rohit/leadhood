import { BadRequestException } from '@nestjs/common';
import type { OpsFieldDefinition } from '../../../core/database/schema/operations.js';

/**
 * Grid (matrix) questions: fixed rows × columns, one answer per cell. Each cell is
 * saved as its own flat key `grid__row__column`, so required checks, units, CSV and
 * formulas treat a cell like any other question. `{grid.column}` is the list of that
 * column's answers (all rows) for SUM / AVG / MIN / MAX / COUNT.
 */

export const GRID_COLUMN_TYPES = ['text', 'number', 'integer', 'boolean', 'select', 'date'] as const;

const KEY_RE = /^[A-Za-z][A-Za-z0-9_]*$/;
const MAX_ROWS = 50;
const MAX_COLUMNS = 12;

export function gridCellKey(gridKey: string, rowKey: string, columnKey: string): string {
  return `${gridKey}__${rowKey}__${columnKey}`;
}

/** Owner setup check: rows and columns present, keys clean and unique, simple column types. */
export function assertGridDefinition(field: OpsFieldDefinition): void {
  const name = field.label || field.key;
  const rows = field.gridRows ?? [];
  const columns = field.gridColumns ?? [];
  if (!rows.length || !columns.length) {
    throw new BadRequestException(`Grid "${name}" needs at least one row and one column`);
  }
  if (rows.length > MAX_ROWS || columns.length > MAX_COLUMNS) {
    throw new BadRequestException(
      `Grid "${name}" can have at most ${MAX_ROWS} rows and ${MAX_COLUMNS} columns`,
    );
  }
  const check = (list: { key?: string; label?: string }[], what: string) => {
    const seen = new Set<string>();
    for (const item of list) {
      const key = String(item.key ?? '');
      if (!KEY_RE.test(key) || key.includes('__')) {
        throw new BadRequestException(
          `Grid "${name}": ${what} key "${key}" must start with a letter and use only letters, digits and single _`,
        );
      }
      if (!String(item.label ?? '').trim()) {
        throw new BadRequestException(`Grid "${name}": ${what} "${key}" needs a label`);
      }
      if (seen.has(key)) throw new BadRequestException(`Grid "${name}": ${what} key "${key}" is used twice`);
      seen.add(key);
    }
  };
  check(rows, 'row');
  check(columns, 'column');
  for (const col of columns) {
    if (!(GRID_COLUMN_TYPES as readonly string[]).includes(col.type)) {
      throw new BadRequestException(
        `Grid "${name}": column "${col.label}" must be one of ${GRID_COLUMN_TYPES.join(', ')}`,
      );
    }
    if (col.type === 'select' && !(col.options ?? []).length) {
      throw new BadRequestException(`Grid "${name}": dropdown column "${col.label}" needs options`);
    }
  }
}

/**
 * One question per cell. A cell is required only when the grid and its column
 * are both required (a column marked required on an optional grid stays optional).
 */
export function expandGridCells(field: OpsFieldDefinition): OpsFieldDefinition[] {
  const out: OpsFieldDefinition[] = [];
  for (const row of field.gridRows ?? []) {
    for (const col of field.gridColumns ?? []) {
      out.push({
        ...col,
        key: gridCellKey(field.key, row.key, col.key),
        label: `${field.label} · ${row.label} · ${col.label}`,
        required: Boolean(field.required && col.required),
        showIf: undefined,
        fields: undefined,
      });
    }
  }
  return out;
}

function eachGrid(fields: OpsFieldDefinition[], visit: (grid: OpsFieldDefinition) => void): void {
  for (const f of fields ?? []) {
    if (f.type === 'grid') visit(f);
    else if (f.type !== 'subform' && f.fields?.length) eachGrid(f.fields, visit);
  }
}

/**
 * Accepts a grid answer sent nested — `{ grid: { row: { column: value } } }` (MCP, API) —
 * and turns it into the flat cell keys. Flat cell keys already in the payload win.
 */
export function flattenGridPayload(
  fields: OpsFieldDefinition[],
  payload: Record<string, unknown>,
): Record<string, unknown> {
  let out = payload;
  eachGrid(fields, (grid) => {
    const nested = payload[grid.key];
    if (!nested || typeof nested !== 'object' || Array.isArray(nested)) return;
    if (out === payload) out = { ...payload };
    delete out[grid.key];
    for (const row of grid.gridRows ?? []) {
      const cells = (nested as Record<string, unknown>)[row.key];
      if (!cells || typeof cells !== 'object' || Array.isArray(cells)) continue;
      for (const col of grid.gridColumns ?? []) {
        const key = gridCellKey(grid.key, row.key, col.key);
        const value = (cells as Record<string, unknown>)[col.key];
        if (value !== undefined && out[key] === undefined) out[key] = value;
        const unit = (cells as Record<string, unknown>)[`${col.key}__unit`];
        if (unit !== undefined && out[`${key}__unit`] === undefined) out[`${key}__unit`] = unit;
      }
    }
  });
  return out;
}

/** Each grid as formula rows (`{grid.column}` lists), read from the flat cell keys. */
export function gridFormulaLists(
  fields: OpsFieldDefinition[],
  values: Record<string, unknown>,
): Record<string, Record<string, unknown>[]> {
  const lists: Record<string, Record<string, unknown>[]> = {};
  eachGrid(fields, (grid) => {
    lists[grid.key] = (grid.gridRows ?? []).map((row) => {
      const cells: Record<string, unknown> = {};
      for (const col of grid.gridColumns ?? []) {
        const key = gridCellKey(grid.key, row.key, col.key);
        if (values[key] !== undefined) cells[col.key] = values[key];
        if (values[`${key}__unit`] !== undefined) cells[`${col.key}__unit`] = values[`${key}__unit`];
      }
      return cells;
    });
  });
  return lists;
}
