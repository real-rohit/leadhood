/**
 * The keys of a patch that were actually given. A validated DTO or an MCP args object can carry
 * keys set to undefined (not sent); spreading those over saved settings would wipe them.
 */
export function definedOnly<T extends object>(patch: T | null | undefined): Partial<T> {
  if (!patch || typeof patch !== 'object') return {};
  return Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) as Partial<T>;
}

/**
 * Removes own keys set to undefined from DTO class instances, nested DTOs and arrays of them.
 * With ES2022+ class fields every declared DTO field exists on the instance, unset ones as
 * undefined, so "only the sent keys" was not visible to services.
 */
export function stripUnsetDtoFields<T>(value: T, depth = 0): T {
  if (depth > 8 || !value || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    for (const item of value) stripUnsetDtoFields(item, depth + 1);
    return value;
  }
  const proto = Object.getPrototypeOf(value);
  if (proto === Object.prototype || proto === null) return value; // plain JSON: nothing unset
  if (value instanceof Date || Buffer.isBuffer(value)) return value;
  for (const key of Object.keys(value as object)) {
    const v = (value as Record<string, unknown>)[key];
    if (v === undefined) delete (value as Record<string, unknown>)[key];
    else stripUnsetDtoFields(v, depth + 1);
  }
  return value;
}
