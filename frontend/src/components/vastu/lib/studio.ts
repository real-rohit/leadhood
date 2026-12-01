// Interior Design studio (Leadhood only): library items dropped into the 3D house, moved, raised, copied and swapped.
// Pure helpers over lib/furniture.ts (placement, clash, vastu by `kind`) and the shared catalog (lib/furnitureCatalog.ts).

import { norm } from './geo';
import { WALL_H, type House3D } from './house3d';
import { FURNITURE, ROOM_SET, furnitureClash, furnitureDef, placeFurniture, type FurnitureItem, type ItemDims } from './furniture';
import { FURNITURE_CATALOG, catalogItem, type CatalogCategory, type CatalogItem } from './furnitureCatalog';
import type { RoomType, VastuState } from './types';

type Turn = Pick<VastuState, 'rot' | 'decl'>;

/** Top of a hanging light or fan: just under a dropped (false) ceiling. */
export const HANG_TOP = 2.55;

/** Hangs from the ceiling (chandelier, pendant, ceiling fan). */
export const hangs = (c: CatalogItem) => !c.wall && /chandelier|ceiling|pendant/.test(`${c.name} ${c.tags.join(' ')}`.toLowerCase());

/** How a library item stands: on a wall at its lift, hanging under the ceiling, flat on the floor (rug), or solid. */
export function dimsOf(c: CatalogItem): ItemDims {
  const { w, d, h } = c.size;
  if (c.wall) return { w, d, h, wall: true, lift: c.lift ?? 1 };
  if (hangs(c)) return { w, d, h, lift: Math.max(0, Math.round((HANG_TOP - h) * 100) / 100), solid: false };
  return h < 0.05 ? { w, d, h, solid: false } : { w, d, h };
}

/** The library item of a placed object (its own, else the built-in item of its kind). */
export const itemOf = (it: Pick<FurnitureItem, 'item' | 'kind'>): CatalogItem | null => catalogItem(it.item) ?? catalogItem(`builtin-${it.kind}`);

/** Display name of a placed object. */
export const itemLabel = (it: Pick<FurnitureItem, 'item' | 'kind' | 'custom'>) => it.custom?.label ?? itemOf(it)?.name ?? FURNITURE[it.kind]?.label ?? it.kind;

/** Place a library item where it was dropped (wall items snap to the nearest wall; vastu-best turn unless given). */
export function placeItem(c: CatalogItem, m: House3D, storey: number, x: number, z: number, s: Turn, rot?: number, id?: string): FurnitureItem | null {
  return placeFurniture(c.kind, m, storey, x, z, s, rot, id ?? c.id, 'near', null, { item: c.id, dims: dimsOf(c) });
}

/** Move a placed object to a point (keeps its turn, its own lift and model). */
export function moveItem(it: FurnitureItem, m: House3D, x: number, z: number, s: Turn, rot = it.rot): FurnitureItem | null {
  const p = placeFurniture(it.kind, m, it.storey, x, z, s, rot, it.id, 'near', it.custom ?? null, { item: it.item, dims: it.dims, lift: it.lift });
  return p && { ...it, x: p.x, z: p.z, rot: p.rot };
}

/** Turn a placed object by `by` degrees where it stands (wall items stay on their wall). */
export function turnItem(it: FurnitureItem, m: House3D, by: number, s: Turn): FurnitureItem {
  const p = placeFurniture(it.kind, m, it.storey, it.x, it.z, s, norm(it.rot + by), it.id, 'never', it.custom ?? null, { item: it.item, dims: it.dims, lift: it.lift });
  return p ? { ...it, x: p.x, z: p.z, rot: p.rot } : it;
}

/** Angle (from the plan's up side, clockwise, snapped to `step`) of a point seen from an object: its new facing. */
export function facingTo(it: Pick<FurnitureItem, 'x' | 'z'>, x: number, z: number, step = 15): number {
  const a = Math.atan2(x - it.x, -(z - it.z)) * 180 / Math.PI;
  return norm(Math.round(a / step) * step);
}

/** Can it be raised or lowered: wall items, hanging ones, and small decor that may sit on a table. */
export function liftable(it: FurnitureItem): boolean {
  const d = furnitureDef(it);
  return d.wall || d.lift > 0 || (!it.custom && d.w <= 0.6 && d.d <= 0.6 && d.h <= 1);
}

/** Raise (+) or lower (−) by `by` metres, kept between the floor and the ceiling (centimetre steps). */
export function liftItem(it: FurnitureItem, by: number): FurnitureItem {
  const d = furnitureDef(it), lift = Math.min(Math.max(0, WALL_H - d.h), Math.max(0, d.lift + by));
  return { ...it, lift: Math.round(lift * 100) / 100 };
}

/** A copy next to it (right, left, in front, behind — the first spot clear of other furniture), with a fresh id. */
export function duplicateItem(it: FurnitureItem, m: House3D, s: Turn, items: FurnitureItem[], id: string): FurnitureItem | null {
  const d = furnitureDef(it), a = it.rot * Math.PI / 180;
  // width axis (along its front) and front axis of the object
  const along = { x: Math.cos(a), z: Math.sin(a) }, front = { x: Math.sin(a), z: -Math.cos(a) };
  const gapW = d.w + 0.1, gapD = d.d + 0.1;
  let first: FurnitureItem | null = null;
  for (const [u, k] of [[along, gapW], [along, -gapW], [front, gapD], [front, -gapD]] as const) {
    const p = placeFurniture(it.kind, m, it.storey, it.x + u.x * k, it.z + u.z * k, s, it.rot, id, 'never', it.custom ?? null, { item: it.item, dims: it.dims, lift: it.lift });
    if (!p) continue;
    const copy: FurnitureItem = { ...it, id, x: p.x, z: p.z, rot: p.rot };
    if (Math.hypot(copy.x - it.x, copy.z - it.z) < 0.05) continue; // pushed back onto the original
    first = first ?? copy;
    if (!furnitureClash(copy, [...items, copy])) return copy;
  }
  return first;
}

/** Swap a placed object for another library item where it stands (same turn; tint dropped, the new piece has its own). */
export function swapItem(it: FurnitureItem, c: CatalogItem, m: House3D, s: Turn): FurnitureItem | null {
  const p = placeFurniture(c.kind, m, it.storey, it.x, it.z, s, it.rot, it.id, 'never', null, { item: c.id, dims: dimsOf(c) });
  return p && { ...p, id: it.id };
}

/** Other items of the same category, to replace it with. */
export const replacements = (c: CatalogItem | null): CatalogItem[] => (c ? FURNITURE_CATALOG.filter(o => o.category === c.category && o.id !== c.id) : []);

/** Does a library item suit a room type (its own room list, else the vastu furnishing set of the room)? */
export function suits(c: CatalogItem, type: RoomType | string | null | undefined): boolean {
  if (!type) return true;
  if (c.rooms.length) return c.rooms.includes(type) || (/bedroom$/.test(type) && c.rooms.includes('bedroom'));
  return !!ROOM_SET[type as RoomType]?.includes(c.kind);
}

/** Categories that have at least one item (in the order of the tabs). */
export const filledCategories = (cats: CatalogCategory[], items: CatalogItem[] = FURNITURE_CATALOG) => cats.filter(c => items.some(i => i.category === c));

/** Finishes for the colour swatches (three.js material colours, RGB numbers; null = the model's own). */
export const TINTS: { id: string; color: number | null }[] = [
  { id: 'natural', color: null },
  { id: 'walnut', color: 0x5b3a24 },
  { id: 'teak', color: 0x9a6a3a },
  { id: 'oak', color: 0xc8a374 },
  { id: 'ivory', color: 0xf0ebe1 },
  { id: 'charcoal', color: 0x3a3a3c },
  { id: 'sage', color: 0x8a9a7b },
  { id: 'navy', color: 0x2f3e5c },
  { id: 'terracotta', color: 0xb5653f },
  { id: 'mustard', color: 0xc9a13b },
];
